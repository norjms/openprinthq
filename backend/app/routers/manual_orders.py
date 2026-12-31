"""Create an order for a model from its page, and (re)send an order's invoice."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..auth import need, Principal
from ..clients.base import ApiError
from ..db import get_db
from ..models import Model, Order, Product, SkuAlias
from ..services import manual_orders
from .farm import _actor

router = APIRouter(prefix="/api")


@router.get("/models/{model_id}/order-price")
def order_price(model_id: int, quantity: int = 1, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    m = db.get(Model, model_id)
    if not m:
        raise HTTPException(404, "model not found")
    return manual_orders.suggest(db, m, quantity)


class Customer(BaseModel):
    first_name: str = Field(default="", max_length=80)
    last_name: str = Field(default="", max_length=80)
    email: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=40)


class Address(BaseModel):
    address_1: str = ""
    address_2: str = ""
    city: str = ""
    state: str = ""
    postcode: str = ""
    country: str = ""


class Option(BaseModel):
    """Something the buyer picked or typed, such as an engraving."""
    name: str = Field(max_length=120)
    value: str = Field(max_length=2000)


class OrderIn(BaseModel):
    customer: Customer
    address: Address | None = None
    quantity: int = 1
    total: float
    fulfilment: str = "pickup"          # pickup | ship
    shipping_cost: float = 0
    due_date: str | None = None
    note: str | None = Field(default=None, max_length=2000)
    send_invoice: bool = True
    print_now: bool = False
    variant_id: int | None = None
    options: list[Option] = Field(default=[], max_length=40)
    here: bool = False                  # in the hub alone, not in WooCommerce
    paid: bool = False                  # for an order in the hub alone: it is paid already


class LineIn(BaseModel):
    sku: str | None = Field(default=None, max_length=80)
    product_id: int | None = None
    variant_id: int | None = None
    quantity: int = 1
    options: list[Option] = Field(default=[], max_length=40)


class HubOrderIn(BaseModel):
    customer: Customer
    address: Address | None = None
    lines: list[LineIn] = Field(max_length=100)
    total: float | None = None
    paid: bool = False
    due_date: str | None = None
    note: str | None = Field(default=None, max_length=2000)
    print_now: bool = False


@router.post("/models/{model_id}/order")
def create_order(model_id: int, body: OrderIn, db: Session = Depends(get_db), who: Principal = Depends(need("store"))):
    m = db.get(Model, model_id)
    if not m:
        raise HTTPException(404, "model not found")
    try:
        out = manual_orders.create(db, m, body.model_dump(), _actor(who))
    except ValueError as e:
        raise HTTPException(400, str(e))
    except ApiError as e:
        raise HTTPException(502, f"WooCommerce said: {getattr(e, 'message', None) or e}")
    db.commit()
    return out


@router.get("/skus")
def sku_list(db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """Every SKU of your products and their colors, to pick from."""
    out = []
    for p in db.execute(select(Product).options(selectinload(Product.variants)).order_by(Product.title)).scalars():
        out.append({"sku": p.sku, "title": p.title, "color": None, "product_id": p.id, "variant_id": None})
        if p.color_mode == "options":
            out += [{"sku": v.sku, "title": p.title, "color": v.color_name, "product_id": p.id, "variant_id": v.id} for v in p.variants if v.active]
    return out


# What the farm takes as sliced: the engine's file_fits.GCODE_ENDINGS, and a 3MF with its G-code.
SLICED = (".gcode.3mf", ".gcode", ".bgcode", ".gco", ".g")


@router.get("/orders/print-files")
def print_file_list(_: Principal = Depends(need("store"))):
    """The farm's sliced files, newest first: one can be the file of a line made for its buyer."""
    from ..clients import farm as farm_client
    try:
        rows = farm_client().e("GET", "/library/files?include_root=false") or []
    except ApiError as e:
        raise HTTPException(502, f"The farm said: {e.message}")
    rows = [{"id": int(r["id"]), "name": r.get("filename") or ""} for r in rows if str(r.get("filename") or "").lower().endswith(SLICED)]
    return sorted(rows, key=lambda r: -r["id"])[:500]


@router.post("/orders")
def create_hub_order(body: HubOrderIn, db: Session = Depends(get_db), who: Principal = Depends(need("store"))):
    """An order that is in no store, with any number of items."""
    try:
        out = manual_orders.create_here(db, body.model_dump(), _actor(who))
    except ValueError as e:
        raise HTTPException(400, str(e)[:1].upper() + str(e)[1:])
    db.commit()
    return out


class StatusIn(BaseModel):
    status: str


@router.post("/orders/{order_id}/status")
def hub_order_status(order_id: int, body: StatusIn, db: Session = Depends(get_db), who: Principal = Depends(need("store"))):
    o = db.get(Order, order_id)
    if not o:
        raise HTTPException(404, "order not found")
    try:
        out = manual_orders.set_status(db, o, body.status, _actor(who))
    except ValueError as e:
        raise HTTPException(400, str(e)[:1].upper() + str(e)[1:])
    db.commit()
    return out


class LineFile(BaseModel):
    file_id: int | None                 # a file in the farm's library; null takes it away


@router.put("/orders/{order_id}/lines/{line_id}/file")
def line_file(order_id: int, line_id: int, body: LineFile, db: Session = Depends(get_db), who: Principal = Depends(need("store"))):
    """The print file made for one line, such as an engraved copy. A paid order's line then goes to the farm with it."""
    from ..clients import farm as farm_client
    from ..jobs import event
    from ..services import farm
    o = db.get(Order, order_id)
    ln = next((x for x in o.lines if x.id == line_id), None) if o else None
    if not ln:
        raise HTTPException(404, "order line not found")
    if ln.farm_job_ids:
        raise HTTPException(409, "This line is at the farm already")
    if body.file_id is not None:
        try:
            f = farm_client().e("GET", f"/library/files/{body.file_id}") or {}
        except ApiError as e:
            raise HTTPException(404 if e.status == 404 else 502, "The farm has no such file" if e.status == 404 else e.message)
        if not str(f.get("filename") or "").lower().endswith(SLICED):
            raise HTTPException(400, "Give a sliced file (.gcode.3mf, .gcode or .bgcode)")
    ln.file_ref, ln.farm_error = str(body.file_id) if body.file_id is not None else None, None
    event(db, f"order:{o.id}", f"Order #{o.number}: {ln.name} {'has its own print file' if ln.file_ref else 'prints the usual file again'}", actor=_actor(who))
    db.flush()
    farm.on_order(db, o, o.status)
    db.commit()
    return {"id": ln.id, "file_id": body.file_id}


class MakeIn(BaseModel):
    values: dict = {}


@router.post("/orders/{order_id}/lines/{line_id}/make")
def make_for_line(order_id: int, line_id: int, body: MakeIn, db: Session = Depends(get_db), who: Principal = Depends(need("write"))):
    """The line's adjustable model with these values, kept as an STL. Nothing is sliced or printed."""
    from ..jobs import event
    from ..serialize import mfile
    from ..services import order_make
    from .catalog import AdjustIn, keep_adjusted
    o = db.get(Order, order_id)
    ln = next((x for x in o.lines if x.id == line_id), None) if o else None
    if not ln:
        raise HTTPException(404, "order line not found")
    f = order_make.script_of(order_make.scripts(db, [o]), ln)
    if not f:
        raise HTTPException(409, "This line's product has no adjustable model that takes the customer's text.")
    text = str(body.values.get(order_make.text_param(f)) or "")
    mf, new = keep_adjusted(db, f, AdjustIn(values=body.values, name=f"Order {o.number} {text}"[:100]), _actor(who))
    if new:                             # one buyer's piece: slicing the product leaves it out (slicing.choose_sources)
        mf.settings = {**(mf.settings or {}), "for_order": str(o.number)}
    ln.made_file_id = mf.id
    event(db, f"order:{o.id}", f"Order #{o.number}: made {mf.filename} for {ln.name}", actor=_actor(who))
    db.commit()
    return {"file": mfile(mf), "new": new}


class AliasItem(BaseModel):
    sku: str | None = Field(default=None, max_length=80)
    product_id: int | None = None
    variant_id: int | None = None
    qty: int = 1


class AliasIn(BaseModel):
    sku: str = Field(max_length=80)
    items: list[AliasItem] = Field(max_length=40)
    note: str | None = Field(default=None, max_length=300)


def _save(db, body: AliasIn, row=None):
    from ..services import skus
    try:
        row = skus.save_alias(db, body.sku, [x.model_dump() for x in body.items], body.note, row)
    except ValueError as e:
        raise HTTPException(400, str(e))
    fixed = skus.fix_open_orders(db)
    db.commit()
    return {**skus.alias_dict(db, row), "orders_fixed": fixed}


@router.get("/sku-aliases")
def aliases(db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """Your other SKUs: second names for products, and sets."""
    from ..services import skus
    return [skus.alias_dict(db, a) for a in db.execute(select(SkuAlias).order_by(SkuAlias.sku)).scalars()]


@router.post("/sku-aliases")
def add_alias(body: AliasIn, db: Session = Depends(get_db), _: Principal = Depends(need("store"))):
    return _save(db, body)


@router.put("/sku-aliases/{alias_id}")
def change_alias(alias_id: int, body: AliasIn, db: Session = Depends(get_db), _: Principal = Depends(need("store"))):
    row = db.get(SkuAlias, alias_id)
    if not row:
        raise HTTPException(404, "That SKU isn't on the list anymore")
    return _save(db, body, row)


@router.delete("/sku-aliases/{alias_id}")
def drop_alias(alias_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("store"))):
    row = db.get(SkuAlias, alias_id)
    if row:
        db.delete(row)
        db.commit()
    return {"ok": True}


@router.post("/orders/{order_id}/send-invoice")
def resend_invoice(order_id: int, db: Session = Depends(get_db), who: Principal = Depends(need("store"))):
    o = db.get(Order, order_id)
    if not o:
        raise HTTPException(404, "order not found")
    try:
        out = manual_orders.send_invoice(db, o, _actor(who))
    except ValueError as e:
        raise HTTPException(400, str(e))
    except ApiError as e:
        raise HTTPException(502, f"WooCommerce said: {getattr(e, 'message', None) or e}")
    db.commit()
    return out
