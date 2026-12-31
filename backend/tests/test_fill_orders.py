"""From a paid order to the parcel, where a store changes its mind on the way. The stores and the farm are fakes."""
import secrets as _s
from datetime import datetime, timedelta, timezone

import pytest
from test_farm import farm_fake  # noqa: F401
from test_stores import _woo_order, shops, woo_store  # noqa: F401


@pytest.fixture
def shop_floor(env, farm_fake, monkeypatch):
    """Two products with a print file, orders sent by the hub, and a farm that numbers its jobs."""
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import Job, Model, ModelFile, Order, OrderLine, Product
    from app.services import shop
    tag, jobs = _s.token_hex(3), iter(range(10**6 + _s.randbelow(10**6), 10**8))
    farm_fake.cancelled = []

    def submit(file_ref=None, quantity=1, job_name=None, priority=None, **k):
        farm_fake.submitted.append((file_ref, quantity, job_name))
        return {"job_ids": [next(jobs)]}
    farm_fake.submit_job = submit

    class Floor:
        farm, tag_, refunds = farm_fake, tag, {}
        first, second = f"FO-{tag}-1", f"FO-{tag}-2"

        def order(self, *skus, status="processing", oid=None, refunds=(), **more):
            oid = oid or 5_000_000 + _s.randbelow(10**6)
            return {"id": oid, "number": str(oid), "status": status, "total": "40.00", "currency": "USD",
                    "date_created_gmt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"), "billing": {"first_name": "Ann"},
                    "refunds": list(refunds), "line_items": [{"id": oid * 10 + i, "sku": sku, "name": f"Item {i + 1}", "quantity": n}
                                                             for i, (sku, n) in enumerate(skus)], **more}

    floor = Floor()

    class Woo:
        def refunds(self, oid):
            return floor.refunds[oid]
    monkeypatch.setattr(shop, "woo", Woo)
    with session_scope() as db:
        for i in (1, 2):
            m = Model(code=f"FO-{tag}-{i}", name=f"Fill {i}", slug=f"fill-{tag}-{i}")
            db.add(m)
            db.flush()
            db.add_all([ModelFile(model_id=m.id, sha256=_s.token_hex(32), filename=f"f{i}.gcode.3mf", kind="3mf_sliced", is_print_file=True,
                                  farm_file_ref=f"file-{i}", farm_kind="openprinthq", library_rel=f"x/{tag}{i}.gcode.3mf"),
                        Product(model_id=m.id, sku=f"FO-{tag}-{i}", title=f"Fill {i}")])
        db.query(Job).filter(Job.kind.in_(("farm.cancel_order", "farm.route_order"))).delete()
        set_setting(db, "order_routing", "hub")
    yield floor
    with session_scope() as db:         # other tests count what there is
        db.query(Job).filter(Job.kind.in_(("farm.cancel_order", "farm.route_order"))).delete()
        set_setting(db, "order_routing", None)
        ids = [p.id for p in db.query(Product).filter(Product.sku.like(f"FO-{tag}-%"))]
        for o in db.query(Order).filter(Order.lines.any(OrderLine.product_id.in_(ids))):
            db.delete(o)
        for m in db.query(Model).filter(Model.code.like(f"FO-{tag}-%")):
            db.delete(m)


def _work(db):
    """Runs the farm jobs that are queued, as the worker would."""
    from app.models import Job
    from app.services import farm
    out = []
    for j in db.query(Job).filter(Job.kind.in_(("farm.cancel_order", "farm.route_order")), Job.state == "queued").order_by(Job.id):
        out.append(j.kind)
        if j.kind == "farm.route_order":
            farm.route_order(db, j.payload["order_id"])
        else:
            farm.cancel_order(db, j.payload["order_id"], j.payload.get("jobs"))
        j.state = "done"
    db.flush()
    return out


def _alerts(db, kind, number):
    from app.models import Alert
    return [a for a in db.query(Alert).filter(Alert.kind == kind) if str(number) in f"{a.title} {a.message}"]


def test_canceling_pulls_what_went_out_of_a_partly_sent_order(env, shop_floor):
    from app.db import session_scope
    from app.kv import set_setting
    from app.services import shop
    f = shop_floor
    with session_scope() as db:
        raw = f.order((f.first, 1), ("NOBODY-KNOWS", 1))
        o = shop.upsert_order(db, raw)
        _work(db)
        jid = o.lines[0].farm_job_ids[0]
        assert o.routed_at is None and "NOBODY-KNOWS" in o.lines[1].farm_error
        set_setting(db, "order_routing", "off")         # and also when orders are queued by hand by now
        shop.upsert_order(db, {**raw, "status": "cancelled"})
        assert _work(db) == ["farm.cancel_order"] and f.farm.cancelled == [jid]
        shop.upsert_order(db, {**raw, "status": "cancelled"})
        assert _work(db) == []                          # once


def test_a_paid_order_is_news_once_and_an_old_one_never(env, shop_floor):
    from app.db import session_scope
    from app.kv import set_setting
    from app.services import shop, stores
    f = shop_floor
    with session_scope() as db:
        raw = f.order((f.first, 1))
        shop.upsert_order(db, raw)
        shop.upsert_order(db, raw)
        assert len(_alerts(db, "order_new", raw["number"])) == 1
        # Connected to a store with a past: its open orders come in, without an alert for each.
        set_setting(db, stores.SINCE.format("woo"), datetime.now(timezone.utc).timestamp())
        old = {**f.order((f.first, 1)), "date_created_gmt": (datetime.now(timezone.utc) - timedelta(days=9)).strftime("%Y-%m-%dT%H:%M:%S")}
        shop.upsert_order(db, old)
        assert not _alerts(db, "order_new", old["number"])
        set_setting(db, stores.SINCE.format("woo"), None)


def test_a_partial_refund_leaves_the_rest_of_the_order(env, shop_floor):
    from app.db import session_scope
    from app.services import shop
    f = shop_floor
    back = lambda raw, line, n: [{"line_items": [{"quantity": -n, "meta_data": [{"key": "_refunded_item_id", "value": str(raw["line_items"][line]["id"])}]}]}]
    with session_scope() as db:
        # Before it went out: one of three is not made.
        raw = f.order((f.first, 3), (f.second, 1))
        f.refunds[raw["id"]] = back(raw, 0, 1)
        o = shop.upsert_order(db, {**raw, "refunds": [{"id": 1, "total": "-10.00"}]})
        _work(db)
        assert [(x[0], x[1]) for x in f.farm.submitted[-2:]] == [("file-1", 2), ("file-2", 1)] and o.raw["refunded"] == 10
        # After it went out: the item that is paid back leaves the queue, the other stays, and somebody is told.
        raw = f.order((f.first, 1), (f.second, 2))
        o = shop.upsert_order(db, raw)
        _work(db)
        first, second = o.lines[0].farm_job_ids[0], o.lines[1].farm_job_ids[0]
        f.refunds[raw["id"]] = back(raw, 0, 1)
        shop.upsert_order(db, {**raw, "refunds": [{"id": 2, "total": "-15.00"}]})
        _work(db)
        assert f.farm.cancelled == [first] and [ln.farm_job_ids for ln in o.lines] == [[second]]
        said = _alerts(db, "order_problem", raw["number"])[-1].message
        assert "Item 1 is off the order" in said and "15.00 USD was refunded" in said
        # Two of one item, one paid back: the hub can't tell which job, so it says so.
        f.refunds[raw["id"]] += back(raw, 1, 1)
        shop.upsert_order(db, {**raw, "refunds": [{"id": 2, "total": "-15.00"}, {"id": 3, "total": "-5.00"}]})
        assert _work(db) == [] and "Item 2: 1 instead of 2, but all of them went to the farm" in _alerts(db, "order_problem", raw["number"])[-1].message
        # Money back for no item, like a late parcel: said, nothing pulled. And nothing twice.
        n = len(f.farm.cancelled)
        f.refunds[raw["id"]] += [{"line_items": []}]
        again = {**raw, "refunds": [{"id": 2, "total": "-15.00"}, {"id": 3, "total": "-5.00"}, {"id": 4, "total": "-1.00"}]}
        shop.upsert_order(db, again)
        assert "the store does not say for which item" in _alerts(db, "order_problem", raw["number"])[-1].message
        f.refunds.clear()                               # not asked again without a new refund
        shop.upsert_order(db, again)
        assert _work(db) == [] and len(f.farm.cancelled) == n and [ln.qty for ln in o.lines] == [1]


def test_a_refund_of_everything_pulls_every_print(env, shop_floor):
    """A refund that names each item, as the stores make it when the whole order is paid back."""
    from app.db import session_scope
    from app.services import shop, stores
    f = shop_floor
    raw = f.order((f.first, 2), (f.second, 1))
    gid = f"gid://shopify/Order/{_s.randbelow(10**9)}"
    fy = {"id": gid, "legacyResourceId": "2", "name": "#5002", "createdAt": datetime.now(timezone.utc).isoformat(), "displayFinancialStatus": "PAID",
          "displayFulfillmentStatus": "UNFULFILLED", "totalPriceSet": {"shopMoney": {"amount": "40.00", "currencyCode": "USD"}},
          "lineItems": {"nodes": [{"id": "a", "sku": f.first, "name": "One", "quantity": 1, "currentQuantity": 1}]}}
    with session_scope() as db:
        o, t = shop.upsert_order(db, raw), stores.upsert_order(db, stores.normalize_shopify(fy))
        _work(db)
        sent = [i for x in (o, t) for ln in x.lines for i in ln.farm_job_ids]
        assert len(sent) == 3
        f.refunds[raw["id"]] = [{"line_items": [{"quantity": -li["quantity"], "meta_data": [{"key": "_refunded_item_id", "value": str(li["id"])}]}
                                                for li in raw["line_items"]]}]
        shop.upsert_order(db, {**raw, "status": "refunded", "refunds": [{"id": 9, "total": "-40.00"}]})
        fy["lineItems"]["nodes"][0]["currentQuantity"] = 0
        stores.upsert_order(db, stores.normalize_shopify({**fy, "displayFinancialStatus": "REFUNDED"}))
        _work(db)
        assert set(sent) <= {c[0] if isinstance(c, tuple) else c for c in f.farm.cancelled} and len(o.lines) == 2 and len(t.lines) == 1


def test_an_edited_shopify_order_makes_what_is_left(env, shop_floor):
    from app.db import session_scope
    from app.services import stores
    f = shop_floor
    gid = f"gid://shopify/Order/{_s.randbelow(10**9)}"
    raw = {"id": gid, "legacyResourceId": "1", "name": "#5001", "createdAt": "2026-12-30T10:00:00Z", "displayFinancialStatus": "PARTIALLY_REFUNDED",
           "displayFulfillmentStatus": "UNFULFILLED", "totalPriceSet": {"shopMoney": {"amount": "40.00", "currencyCode": "USD"}},
           "totalRefundedSet": {"shopMoney": {"amount": "20.00"}}, "lineItems": {"nodes": [
               {"id": "a", "sku": f.first, "name": "One", "quantity": 3, "currentQuantity": 2}, {"id": "b", "sku": f.second, "name": "Two", "quantity": 1, "currentQuantity": 0}]}}
    with session_scope() as db:
        o = stores.upsert_order(db, stores.normalize_shopify(raw))
        assert [(ln.name, ln.qty) for ln in o.lines] == [("One", 2)] and o.raw["refunded"] == 20 and o.status == "processing"
        e = stores.normalize_etsy({"receipt_id": 1, "is_paid": True, "status": "partially refunded", "refunds": [{"amount": {"amount": 550, "divisor": 100}}]})
        assert e["raw"]["refunded"] == 5.5 and e["status"] == "processing"


def test_shopify_with_nothing_open_to_ship_is_not_called_shipped(env, shops):
    from app.clients.base import ApiError
    from app.db import session_scope
    from app.models import Order
    from app.services import stores
    gid = f"gid://shopify/Order/{_s.randbelow(10**9)}"
    shops["shopify"].fulfill_order = lambda *a, **k: 0
    shops["shopify"].orders[gid] = {"displayFinancialStatus": "PAID", "displayFulfillmentStatus": "ON_HOLD"}
    with session_scope() as db:
        o = Order(channel="shopify", ext_id=gid, number="7", status="processing")
        db.add(o)
        db.flush()
        with pytest.raises(ApiError, match="nothing open to ship"):
            stores.mark_shipped(db, o)
        assert o.status == "processing"
        shops["shopify"].orders[gid]["displayFulfillmentStatus"] = "FULFILLED"          # shipped there already
        assert stores.mark_shipped(db, o)["status"] == "completed"


def test_an_order_is_sent_and_canceled_from_the_orders_page(env, shop_floor, woo_store):
    from app.db import session_scope
    from app.kv import set_setting
    f, c = shop_floor, woo_store
    with session_scope() as db:
        set_setting(db, "order_routing", "off")
    body = {"customer": {"first_name": "Bo"}, "lines": [{"sku": f.first}, {"sku": f.second}], "paid": True, "due_date": "2027-01-05T23:00:00.000Z"}
    oid = c.post("/api/orders", json=body).json()["order_id"]
    row = lambda: next(o for o in c.get("/api/orders").json() if o["id"] == oid)
    assert row()["print"] is None and row()["due_at"].startswith("2027-01-05T23:00")
    assert c.post(f"/api/orders/{oid}/send").json() == {"jobs": 2, "problems": []}
    assert row()["print"]["jobs"] == 2 and c.post(f"/api/orders/{oid}/send").json()["jobs"] == 0        # nothing twice
    assert c.post(f"/api/orders/{oid}/status", json={"status": "cancelled"}).json()["status"] == "cancelled"
    with session_scope() as db:
        assert _work(db) == ["farm.cancel_order"] and len(f.farm.cancelled) == 2
    assert c.post(f"/api/orders/{oid}/send").status_code == 409


def test_a_due_date_is_the_same_day_from_every_page():
    from app.services.schedule import due_from
    assert due_from("2027-01-05").isoformat() == "2027-01-05T17:00:00+00:00"
    assert due_from("2027-01-05T17:00:00-06:00").astimezone(timezone.utc).isoformat() == "2027-01-05T23:00:00+00:00"
    assert due_from("2027-01-05T23:00:00.000Z").isoformat() == "2027-01-05T23:00:00+00:00"


def test_create_order_in_woocommerce_names_the_color(env, woo_store, monkeypatch):
    from app import clients
    from app.db import session_scope
    from app.models import Product
    from app.services import manual_orders
    from test_stores import _product
    made = []

    class Woo:
        def create_order(self, data):
            made.append(data)
            n = 7_000_000 + _s.randbelow(10**6)
            return {"id": n, "number": str(n), "status": "pending", "total": "20.00", "currency": "USD",
                    "line_items": [{"id": n, "quantity": 1, "name": "Vase", **data["line_items"][0]}]}
    woo_store.woo("https://colors.example")
    monkeypatch.setattr(clients, "woo", Woo)
    pid = _product(env)
    with session_scope() as db:
        p = db.get(Product, pid)
        p.woo_product_id, p.variants[0].woo_variation_id = 61, 62
        red, blue = p.variants[0], p.variants[1]
        body = {"customer": {"first_name": "Bo"}, "total": 20, "options": [{"name": "Text", "value": "For Ann"}]}
        manual_orders.create(db, p.model, {**body, "variant_id": red.id}, "me")
        assert (made[-1]["line_items"][0]["product_id"], made[-1]["line_items"][0]["variation_id"]) == (61, 62)
        assert {"key": "Text", "value": "For Ann"} in made[-1]["line_items"][0]["meta_data"]
        out = manual_orders.create(db, p.model, {**body, "variant_id": blue.id}, "me")          # a color the store does not have
        line = made[-1]["line_items"][0]
        assert "product_id" not in line and {"key": "_artisan_sku", "value": blue.sku} in line["meta_data"]
        from app.models import Order
        assert db.get(Order, out["order_id"]).lines[0].variant_id == blue.id
        with pytest.raises(ValueError, match="color"):
            manual_orders.create(db, p.model, {**body, "variant_id": 10**9}, "me")


def test_parts_come_off_once_and_only_where_they_are_counted(env, monkeypatch):
    from app.db import session_scope
    from app.models import Order, OrderLine
    from app.services import availability, connections, shop
    from test_stores import _product
    took = []

    class Inventree:
        def stock(self, part, in_stock):
            return [{"pk": 1, "quantity": 3, "updated": "a"}, {"pk": 2, "quantity": 50, "updated": "b"}]

        def remove_stock(self, items, notes):
            took.append(items)
    monkeypatch.setattr(shop, "inventree", Inventree)
    monkeypatch.setattr(availability, "unit_requirements", lambda p, v: [("part", 9, 2, "Magnet"), ("filament", 1, 5, "PLA")])
    pid = _product(env, colors=())
    with session_scope() as db:
        mk = lambda: Order(channel="hub", ext_id=_s.token_hex(4), number="H", status="completed", lines=[OrderLine(product_id=pid, qty=2)])
        a, b = mk(), mk()
        db.add_all([a, b])
        db.flush()
        monkeypatch.setattr(connections, "is_connected", lambda kind, team_id=None: False)
        assert "not connected" in shop.consume_order(db, a.id)["skipped"] and a.consumed and a.consumed_at is None and not took
        monkeypatch.setattr(connections, "is_connected", lambda kind, team_id=None: True)
        assert shop.consume_order(db, b.id)["removed"] == [{"part": 9, "qty": 4, "short": 0}]
        assert took == [[{"pk": 1, "quantity": 3}, {"pk": 2, "quantity": 1}]] and b.consumed_at
        assert shop.consume_order(db, b.id) == {"skipped": True} and len(took) == 1
