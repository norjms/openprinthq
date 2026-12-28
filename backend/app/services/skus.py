"""What an order line is: which products it prints, in which color, and what the buyer typed.

A line's SKU is a product's or a color's own, or one of your other SKUs (`SkuAlias`): another name for a product, or a
set of several. What the buyer picked or typed (a color, an engraving) stays on the line as `options`.
"""
from __future__ import annotations

import html
import re

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Order, OrderLine, Product, SkuAlias, Variant

OPEN = ("pending", "on-hold", "processing")
MAX_ITEMS = 40


# ---- what the buyer picked or typed ----
def _text(v) -> str:
    if isinstance(v, (list, tuple)):
        return ", ".join(x for x in map(_text, v) if x)
    if isinstance(v, dict):
        v = v.get("value") or v.get("label") or v.get("name") or ""
    s = re.sub(r"<br\s*/?>|</p>", "\n", str(v if v is not None else ""), flags=re.I)
    return html.unescape(re.sub(r"<[^>]*>", "", s)).strip()[:2000]


def options(pairs) -> list[dict]:
    """[{name, value}] from a store's (name, value) pairs, without the store's own hidden ones (they begin with _)."""
    out = []
    for name, value in pairs:
        name, value = _text(name)[:120], _text(value)
        if name and value and not name.startswith("_"):
            out.append({"name": name, "value": value})
    return out[:60]


def woo_options(li: dict) -> list[dict]:
    return options((m.get("display_key") or m.get("key"), m.get("display_value") or m.get("value"))
                   for m in li.get("meta_data") or [] if not str(m.get("key") or "_").startswith("_"))


# ---- SKU to products ----
def find(db: Session, sku: str | None) -> list[dict] | None:
    """What a SKU stands for: [{product_id, variant_id, qty}], or None. A product's own SKU comes before an alias."""
    sku = (sku or "").strip()
    if not sku:
        return None
    v = db.execute(select(Variant).where(Variant.sku == sku)).scalar()
    if v:
        return [{"product_id": v.product_id, "variant_id": v.id, "qty": 1}]
    p = db.execute(select(Product).where(Product.sku == sku)).scalar()
    if p:
        return [{"product_id": p.id, "variant_id": None, "qty": 1}]
    a = db.execute(select(SkuAlias).where(func.lower(SkuAlias.sku) == sku.lower())).scalar()
    return [dict(x) for x in a.items] if a and a.items else None


def put(db: Session, ln: OrderLine, items: list[dict] | None) -> None:
    """Set what a line prints. One product: the line's own product and color. A set, or more than one of it: its parts."""
    items = [{"product_id": i["product_id"], "variant_id": i.get("variant_id"), "qty": max(1, int(i.get("qty") or 1))}
             for i in items or [] if db.get(Product, i["product_id"])]
    for i in items:
        i["variant_id"] = i["variant_id"] or _color(db, i["product_id"], ln.options)
    one = len(items) == 1 and items[0]["qty"] == 1
    ln.product_id = items[0]["product_id"] if len(items) == 1 else None
    ln.variant_id = items[0]["variant_id"] if len(items) == 1 else None
    ln.parts = None if one or not items else items


def _color(db: Session, product_id: int, opts: list | None) -> int | None:
    """The product's color that the buyer named in an option, when the SKU didn't say it."""
    said = {str(o.get("value") or "").strip().lower() for o in opts or []}
    hits = [v.id for v in db.execute(select(Variant).where(Variant.product_id == product_id)).scalars()
            if v.color_name.strip().lower() in said]
    return hits[0] if len(hits) == 1 else None


def items_of(db: Session, ln: OrderLine) -> list[tuple[Product, Variant | None, int]]:
    """What a line prints, with the quantities of the whole line. Empty when its SKU is unknown."""
    rows = ln.parts or ([{"product_id": ln.product_id, "variant_id": ln.variant_id, "qty": 1}] if ln.product_id else [])
    out = []
    for r in rows:
        p = db.get(Product, r["product_id"])
        if p:
            v = db.get(Variant, r["variant_id"]) if r.get("variant_id") else None
            out.append((p, v, int(r.get("qty") or 1) * (ln.qty or 1)))
    return out


# ---- your other SKUs ----
def alias_dict(db: Session, a: SkuAlias) -> dict:
    items = []
    for i in a.items or []:
        p, v = db.get(Product, i["product_id"]), db.get(Variant, i["variant_id"]) if i.get("variant_id") else None
        items.append({**i, "sku": (v or p).sku if p else None, "title": p.title if p else None,
                      "color": v.color_name if v else None, "model_id": p.model_id if p else None})
    return {"id": a.id, "sku": a.sku, "note": a.note, "items": items}


def save_alias(db: Session, sku: str, items: list[dict], note: str | None = None, row: SkuAlias | None = None) -> SkuAlias:
    """Make or change one. An item names a product by its SKU, or by its id."""
    sku = (sku or "").strip()
    if not sku or len(sku) > 80:
        raise ValueError("Give the SKU, up to 80 characters")
    if db.execute(select(Product.id).where(Product.sku == sku)).first() or db.execute(select(Variant.id).where(Variant.sku == sku)).first():
        raise ValueError(f"{sku} is already the SKU of one of your products")
    twin = db.execute(select(SkuAlias).where(func.lower(SkuAlias.sku) == sku.lower())).scalar()
    if twin and twin is not row:
        raise ValueError(f"{sku} is on the list already")
    if not items or len(items) > MAX_ITEMS:
        raise ValueError(f"Give 1 to {MAX_ITEMS} products")
    clean = []
    for i in items:
        qty = int(i.get("qty") or 1)
        if not 1 <= qty <= 500:
            raise ValueError("A quantity is 1 to 500")
        if i.get("product_id"):
            p, v = db.get(Product, i["product_id"]), db.get(Variant, i["variant_id"]) if i.get("variant_id") else None
            if not p or (i.get("variant_id") and (not v or v.product_id != p.id)):
                raise ValueError("One of the products isn't there anymore")
            clean.append({"product_id": p.id, "variant_id": v.id if v else None, "qty": qty})
            continue
        s = str(i.get("sku") or "").strip()
        v = db.execute(select(Variant).where(Variant.sku == s)).scalar()
        p = None if v else db.execute(select(Product).where(Product.sku == s)).scalar()
        if not v and not p:
            raise ValueError(f"No product has the SKU {s or '(none)'}")
        clean.append({"product_id": v.product_id if v else p.id, "variant_id": v.id if v else None, "qty": qty})
    if row is None:
        row = SkuAlias(sku=sku)
        db.add(row)
    row.sku, row.items, row.note = sku, clean, (note or "").strip()[:300] or None
    db.flush()
    return row


def fix_open_orders(db: Session) -> int:
    """After the list changed: lines of open orders that weren't known, or hadn't gone to the farm, are read again."""
    from .farm import on_order
    n = 0
    for o in db.execute(select(Order).where(Order.status.in_(OPEN))).scalars():
        hit = False
        for ln in o.lines:
            if ln.farm_job_ids:
                continue
            got = find(db, ln.sku)
            if got is None and (ln.product_id is None and not ln.parts):
                continue
            if got is None:
                continue        # matched by the store's listing, not by its SKU
            before = (ln.product_id, ln.variant_id, ln.parts)
            put(db, ln, got)
            if (ln.product_id, ln.variant_id, ln.parts) != before:
                ln.farm_error, hit, n = None, True, n + 1
        if hit:
            on_order(db, o, o.status)
    return n


# ---- the ordered color, on the printer ----
def color_overrides(product: Product, variant: Variant | None, slots: list[dict]) -> list[dict] | None:
    """The file's filaments with the ordered color on the slot that has it, for the engine. None: nothing to change, or it
    can't be told which slot that is (more than one filament, and the product's own list doesn't settle it)."""
    slots = [s for s in slots or [] if s.get("slot_id") is not None]
    if not variant or not slots:
        return None
    from .availability import HEX_TOLERANCE, hex_dist, norm_hex, same_material
    follow = [f for f in product.filaments if f.follows_variant]
    if len(slots) == 1:
        hit = slots[0]
    else:
        fixed = [f for f in product.filaments if not f.follows_variant]

        def is_fixed(s):
            h = norm_hex(s.get("color"))
            return any(same_material(f.material, s.get("type")) and h and norm_hex(f.color_hex)
                       and hex_dist(h, norm_hex(f.color_hex)) <= HEX_TOLERANCE for f in fixed)
        left = [s for s in slots if not is_fixed(s)]
        if len(follow) != 1 or len(left) != 1:
            by_slot = [s for s in slots if len(follow) == 1 and s["slot_id"] == follow[0].slot]
            if len(by_slot) != 1 or len(product.filaments) != len(slots):
                return None
            left = by_slot
        hit = left[0]
    color = norm_hex(variant.color_hex)
    if not color:
        return None
    from .slicing import material_type
    kind = material_type(variant.material) if variant.material else hit.get("type")
    if norm_hex(hit.get("color")) == color and same_material(kind, hit.get("type")):
        return []       # the file is in that color already
    # by_level: matched like the file's own filaments, at the farm's match level
    return [{"slot_id": s["slot_id"], "type": kind if s is hit else s.get("type"),
             "color": color if s is hit else s.get("color"), "by_level": True} for s in slots]
