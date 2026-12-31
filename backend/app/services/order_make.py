"""An order's line whose product is an adjustable model (services/scad.py): the customer's words go into one of the script's
texts, a person looks at the result, and the STL stays with the line. Slicing and printing are still theirs to start."""
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ModelFile, Order, OrderLine, Product
from . import scad

_WORDS = re.compile(r"personal|engrav|inscri|custom|text|name|message|initial|letter", re.I)
_CHOICE = re.compile(r"colou?r|size|material|option|style|variation", re.I)
_NOTHING = re.compile(r"^not requested on this item\.?$", re.I)          # Etsy, for a buyer who typed nothing


def text_param(f: ModelFile) -> str | None:
    return ((f.settings or {}).get("order_text") or {}).get("name")


def texts(offered: list[dict]) -> list[dict]:
    return [p for p in offered if isinstance(p["value"], str) and not p.get("options")]


def set_text_param(f: ModelFile, name: str | None) -> None:
    """Remembered with its length, so that a list of orders needn't read the script. One script of a model has it."""
    p = next((x for x in texts(scad.read(f)) if x["name"] == name), None)
    if name and not p:
        raise scad.ScadError("This script has no such text.")
    for other in f.model.files if name else [f]:
        if "order_text" in (other.settings or {}):
            other.settings = {k: v for k, v in other.settings.items() if k != "order_text"}
    if p:
        f.settings = {**(f.settings or {}), "order_text": {"name": name, "label": p["label"], "max_length": p.get("max_length") or 500}}


def words(ln: OrderLine) -> str:
    """What the customer most likely wants on it: the option that sounds like a text, else the only one that isn't a choice."""
    said = [x for x in ln.options or [] if str(x.get("value") or "").strip() and not _NOTHING.match(str(x["value"]).strip())]
    pick = next((x for x in said if _WORDS.search(str(x.get("name") or ""))), None)
    if not pick:
        rest = [x for x in said if not _CHOICE.search(str(x.get("name") or ""))]
        pick = rest[0] if len(rest) == 1 else None
    return " ".join(str(pick["value"]).split()) if pick else ""


def products_of(ln: OrderLine) -> set[int]:
    return {i for i in [ln.product_id, *(x.get("product_id") for x in ln.parts or [])] if i}


def made_each(db: Session, orders: list[Order]) -> set[int]:
    """The products on these orders that are made for each buyer: their lines wait for a print file of their own."""
    ids = {i for o in orders for ln in o.lines for i in products_of(ln)}
    return set(db.execute(select(Product.id).where(Product.id.in_(ids), Product.personalized.is_(True))).scalars()) if ids else set()


def scripts(db: Session, orders: list[Order]) -> dict[int, ModelFile]:
    """{product id: the script that takes the customer's text}, for the products on these orders."""
    ids = {i for o in orders for ln in o.lines for i in products_of(ln)}
    if not ids:
        return {}
    rows = db.execute(select(Product.id, ModelFile).join(ModelFile, ModelFile.model_id == Product.model_id)
                      .where(Product.id.in_(ids), ModelFile.filename.ilike("%.scad"))).all()
    return {pid: f for pid, f in rows if text_param(f) and scad.is_script(f)}


def script_of(found: dict[int, ModelFile], ln: OrderLine) -> ModelFile | None:
    return next((found[i] for i in [ln.product_id, *(x.get("product_id") for x in ln.parts or [])] if i in found), None)


def on_line(db: Session, found: dict[int, ModelFile], ln: OrderLine) -> dict | None:
    """What an order shows: the model made for the line, or that one can be made, and what is wrong with the text."""
    made = db.get(ModelFile, ln.made_file_id) if ln.made_file_id else None
    f = script_of(found, ln)
    if not made and not f:
        return None
    out = {"file": {"id": f.id, "filename": f.filename} if f else None, "text": words(ln), "problem": None,
           "made": {"id": made.id, "filename": made.filename, "model_id": made.model_id, "download": f"/api/files/{made.id}/download"} if made else None}
    if f and not made:
        rule = f.settings["order_text"]
        if len(out["text"]) > rule["max_length"]:
            out["problem"] = scad.too_long(rule["label"], out["text"], rule["max_length"])
    return out
