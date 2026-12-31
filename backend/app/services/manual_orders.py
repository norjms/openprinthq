"""Orders made in the hub: "print me one of these".

Without WooCommerce, or when asked, an order lives only in the hub (`create_here`): it has any number of lines, and you
say yourself when it is paid. With WooCommerce:

The hub creates a pending WooCommerce order (so it has a payment link and Woo's own invoice email), mirrors it
into Orders like any store order, and either sends it to the farm straight away or lets the normal routing print
it once it is paid, asking each time.

Price: the store price when the model has one, else the approved slice's cost on the default printer through the
quote pricing (markup, setup fee, minimum). Either way the person can change it.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from ..models import Model, Order


def suggest(db: Session, model: Model, qty: int = 1) -> dict:
    """A price for qty of the model, and where it came from."""
    from . import quotes, slicing
    qty = max(1, int(qty or 1))
    prod = model.product
    cur = quotes.config(db).get("currency") or "USD"
    if prod and (prod.sale_price or prod.price):
        unit = float(prod.sale_price or prod.price)
        return {"source": "store", "unit": round(unit, 2), "total": round(unit * qty, 2), "currency": cur,
                "detail": f"store price {unit:.2f} each"}
    prof = slicing.default_profile(db)
    r = slicing.result_for(db, model.id, prof.id, create=False) if prof else None
    stats = (r.approved_stats if r and r.approved_file_ids else None) or {}
    cost = slicing.cost_of(db, model, prof, stats) if prof and stats else None
    if not cost:
        return {"source": "none", "unit": None, "total": None, "currency": cur,
                "detail": "no store price and no approved slice: type a price"}
    c = quotes.config(db)
    markup, setup, minimum = float(c.get("markup") or 1), float(c.get("setup_fee") or 0), float(c.get("minimum") or 0)
    unit = cost["total"] * markup
    total = max(minimum, unit * qty + setup)
    return {"source": "slice", "unit": round(unit, 2), "total": round(total, 2), "currency": cur,
            "detail": f"cost {cost['total']:.2f} each on {prof.name} (filament {cost['material']:.2f} + printer "
                      f"{cost['machine']:.2f}) x {markup:g} markup, + {setup:.2f} setup, minimum {minimum:.2f}"}


def _money(v) -> str:
    return f"{float(v):.2f}"


def _due(row: Order, text) -> None:
    if text:
        from .schedule import due_from
        try:
            row.due_at = due_from(str(text))
        except ValueError:
            pass


def _next_number(db: Session) -> str:
    """H-1001, H-1002...: numbers of their own, so they are never mistaken for a store's."""
    from ..kv import set_setting, setting
    n = int(setting(db, "hub_order_last", 1000) or 1000) + 1
    set_setting(db, "hub_order_last", n)
    return f"H-{n}"


def create_here(db: Session, body: dict, actor: str) -> dict:
    """An order that is in no store: {customer, lines: [{sku | product_id, variant_id, quantity, options}], total, paid,
    due_date, note, print_now}. An unpaid one waits; a paid one goes to the farm like any other."""
    from ..jobs import event
    from ..models import OrderLine, Product, Variant
    from . import farm, quotes, skus, stores
    cust = body.get("customer") or {}
    name = " ".join(x for x in ((cust.get("first_name") or "").strip(), (cust.get("last_name") or "").strip()) if x)
    if not name:
        raise ValueError("give the customer's name")
    if not body.get("lines"):
        raise ValueError("add at least one item")
    total = body.get("total")
    if total is not None and float(total) < 0:
        raise ValueError("the price can't be negative")
    lines = []
    for x in body["lines"]:
        ln = OrderLine(qty=max(1, min(500, int(x.get("quantity") or 1))), options=skus.options((o.get("name"), o.get("value")) for o in x.get("options") or []))
        if x.get("product_id"):
            p = db.get(Product, x["product_id"])
            v = db.get(Variant, x["variant_id"]) if x.get("variant_id") else None
            if not p or (x.get("variant_id") and (not v or v.product_id != p.id)):
                raise ValueError("one of the products isn't there anymore")
            ln.sku, ln.name = (v or p).sku, p.title + (f" - {v.color_name}" if v else "")
            skus.put(db, ln, [{"product_id": p.id, "variant_id": v.id if v else None, "qty": 1}])
        else:
            ln.sku = (x.get("sku") or "").strip() or None
            items = skus.find(db, ln.sku)
            if not items:
                raise ValueError(f"no product has the SKU {ln.sku or '(none)'}")
            skus.put(db, ln, items)
            titles = [p.title for p, _, _ in skus.items_of(db, ln)]
            ln.name = (x.get("name") or " + ".join(titles))[:300]
        lines.append(ln)
    number = _next_number(db)
    row = Order(channel=stores.HUB, ext_id=number, number=number, status="processing" if body.get("paid") else "on-hold",
                customer=name[:200], total=float(total) if total is not None else None,
                currency=quotes.config(db).get("currency") or "USD", placed_at=datetime.now(timezone.utc),
                raw={"email": (cust.get("email") or "").strip() or None, "phone": (cust.get("phone") or "").strip() or None,
                     "address": body.get("address") or None, "customer_note": (body.get("note") or "").strip() or None})
    row.lines = lines
    db.add(row)
    _due(row, body.get("due_date"))
    db.flush()
    event(db, f"order:{row.id}", f"Order #{number} created in the hub for {name}", actor=actor)
    out = {"order_id": row.id, "woo_order_id": None, "number": number, "payment_url": None, "total": row.total,
           "invoice_sent": False, "print": None, "store": None}
    if body.get("print_now"):
        out["print"] = farm.route_order(db, row.id, force=True)
    elif body.get("paid"):
        farm.on_order(db, row, None)
    stores.queue_stock_sync(db, delay=1, priority=1)
    db.flush()
    return out


def set_status(db: Session, o: Order, status: str, actor: str) -> dict:
    """Paid, waiting, canceled or done, for an order that is in no store, or whose store is gone."""
    from ..jobs import enqueue, event
    from . import farm, stores
    if stores.store_state(db, o) not in ("hub", "gone"):
        raise ValueError("this order's status comes from its store")
    if status not in ("on-hold", "processing", "completed", "cancelled"):
        raise ValueError("a status is on-hold, processing, completed or `cancelled`")
    prev, o.status = o.status, status
    if prev != status:
        event(db, f"order:{o.id}", f"Order #{o.number}: {prev} -> {status}", actor=actor)
        farm.on_order(db, o, prev)
        if status == "completed" and not o.consumed:
            enqueue(db, "order.consume", ref=f"order:{o.id}", payload={"order_id": o.id})
        stores.queue_stock_sync(db, delay=1, priority=1)
    return {"id": o.id, "status": o.status}


def create(db: Session, model: Model, body: dict, actor: str) -> dict:
    """Create the Woo order, mirror it, then optionally email the invoice and send it to the farm. Without WooCommerce,
    or with here: the order is made in the hub alone."""
    from .stores import connected
    if body.get("here") or not connected("woo"):
        if not model.product:
            raise ValueError("this model has no product yet, so it can't be ordered")
        return create_here(db, {**body, "lines": [{"product_id": model.product.id, "variant_id": body.get("variant_id"),
                                                   "quantity": body.get("quantity"), "options": body.get("options")}]}, actor)
    from ..clients import woo
    from ..jobs import event
    from . import farm, shop
    cust = body.get("customer") or {}
    email = (cust.get("email") or "").strip()
    first, last = (cust.get("first_name") or "").strip(), (cust.get("last_name") or "").strip()
    if not (first or last):
        raise ValueError("give the customer's name")
    if body.get("send_invoice") and not email:
        raise ValueError("an invoice needs the customer's email")
    qty = max(1, min(500, int(body.get("quantity") or 1)))
    try:
        total = float(body.get("total"))
    except (TypeError, ValueError):
        raise ValueError("give a price")
    if total < 0:
        raise ValueError("the price can't be negative")
    prod = model.product
    v = next((x for x in prod.variants if x.id == body.get("variant_id")), None) if prod and body.get("variant_id") else None
    if body.get("variant_id") and not v:
        raise ValueError("that color isn't there anymore")
    sku = (v or prod).sku if prod else None
    line = {"quantity": qty, "subtotal": _money(total), "total": _money(total),
            "meta_data": [{"key": x["name"], "value": x["value"]} for x in body.get("options") or [] if (x.get("value") or "").strip()]}
    if prod and prod.woo_product_id and (not v or v.woo_variation_id):
        line["product_id"] = prod.woo_product_id
        if v:
            line["variation_id"] = v.woo_variation_id
    else:           # the store does not have it (in this color): the line says what it is
        line["name"] = model.name + (f" - {v.color_name}" if v else "")
        if sku:
            line["meta_data"].append({"key": "_artisan_sku", "value": sku})
    billing = {"first_name": first, "last_name": last, "email": email or None, "phone": (cust.get("phone") or "").strip() or None}
    addr = body.get("address") or {}
    for k in ("address_1", "address_2", "city", "state", "postcode", "country"):
        if (addr.get(k) or "").strip():
            billing[k] = addr[k].strip()
    billing = {k: v for k, v in billing.items() if v}
    data = {"status": "pending", "set_paid": False, "billing": billing, "line_items": [line],
            "customer_note": (body.get("note") or "").strip() or None,
            "meta_data": [{"key": "_artisan_manual", "value": actor or "hub"}]}
    if body.get("fulfilment") == "ship":
        data["shipping"] = {k: v for k, v in billing.items() if k not in ("email", "phone")}
        data["shipping_lines"] = [{"method_id": "flat_rate", "method_title": "Shipping",
                                   "total": _money(body.get("shipping_cost") or 0)}]
    else:
        data["shipping_lines"] = [{"method_id": "local_pickup", "method_title": "Pickup", "total": "0.00"}]
    data = {k: v for k, v in data.items() if v is not None}
    w = woo()
    created = w.create_order(data)
    row = shop.upsert_order(db, created)
    _due(row, body.get("due_date"))
    out = {"order_id": row.id, "woo_order_id": created.get("id"), "number": row.number,
           "payment_url": created.get("payment_url"), "total": created.get("total"),
           "invoice_sent": False, "print": None}
    event(db, f"order:{row.id}", f"Order #{row.number} created in the hub for {model.code} {model.name}", actor=actor)
    if body.get("send_invoice"):
        try:
            w.send_order_details(created["id"], email)
            out["invoice_sent"] = True
            event(db, f"order:{row.id}", f"Invoice emailed to {email}", actor=actor)
        except Exception as e:  # noqa: BLE001
            out["invoice_error"] = (getattr(e, "message", None) or str(e))[:300]
    if body.get("print_now"):
        db.flush()
        out["print"] = farm.route_order(db, row.id, force=True)
    db.flush()
    return out


def send_invoice(db: Session, order: Order, actor: str) -> dict:
    from ..clients import woo
    from ..jobs import event
    if order.channel != "woo":
        raise ValueError("only an order in WooCommerce has an invoice to send")
    woo().send_order_details(order.woo_order_id)
    event(db, f"order:{order.id}", f"Invoice emailed for order #{order.number}", actor=actor)
    return {"invoice_sent": True}
