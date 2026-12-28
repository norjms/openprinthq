"""Mobile API: the rest of the shop, for a big screen (docs/mobile-api.md, The shop). An order by hand, shipping it, a line's
own print file, what a file costs to print and the prices quotes use, what there is to buy, and the reports.

Every call goes through the web page's own handler, so the app and the web never disagree and ask for the same permission.
"""
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..auth import Principal, need
from ..db import get_db
from . import farm, manual_orders, ops, quotes

router = APIRouter(prefix="/api/mobile/v1", tags=["mobile"])


@router.get("/skus")
def skus(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    return {"skus": manual_orders.sku_list(db, p)}


@router.post("/orders")
def order_new(body: manual_orders.HubOrderIn, db: Session = Depends(get_db), p: Principal = Depends(need("store"))):
    """An order that is in no store, with any number of items."""
    return manual_orders.create_hub_order(body, db, p)


@router.post("/orders/{order_id}/ship")
def order_ship(order_id: int, body: ops.ShipIn, db: Session = Depends(get_db), p: Principal = Depends(need("store"))):
    """Marks it shipped in its store, which tells the buyer, with the carrier and the tracking number when there are any."""
    return ops.ship_order(order_id, body, db, p)


@router.post("/orders/{order_id}/steps/{step_id}")
def order_step(order_id: int, step_id: str, body: ops.StepDone, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """One step between printing and shipping, done or open again. The steps stand on the order."""
    return ops.order_step(order_id, step_id, body, db, p)


@router.put("/orders/{order_id}/problem")
def order_problem(order_id: int, body: ops.ProblemIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    return ops.order_problem(order_id, body, db, p)


@router.get("/print-files")
def print_files(p: Principal = Depends(need("store"))):
    """The farm's sliced files, newest first, for a line that is made for its buyer."""
    return {"files": manual_orders.print_file_list(p)}


@router.put("/orders/{order_id}/lines/{line_id}/file")
def order_line_file(order_id: int, line_id: int, body: manual_orders.LineFile, db: Session = Depends(get_db),
                    p: Principal = Depends(need("store"))):
    return manual_orders.line_file(order_id, line_id, body, db, p)


# ---------------------------------------------------------------- what a file costs, and the prices quotes use

def _priced(d: dict) -> dict:
    """The pictures under this API, where a phone's key reaches them."""
    return {**d, "previews": [f"/quotes/{d['id']}/preview/{str(u).rsplit('/', 1)[-1]}" for u in d.get("previews") or []]}


@router.post("/quotes/calculate")
async def calculate(file: UploadFile = File(...), db: Session = Depends(get_db), p: Principal = Depends(need("slice"))):
    """Slices a file of your own to say what it costs to print. Ask for its id until status is ready or failed."""
    return _priced(await quotes.calculate(file, db, p))


@router.get("/quotes/calculate/{qid}")
def calculated(qid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    return _priced(quotes.calculated(qid, db, p))


@router.get("/quotes/settings")
def quote_settings(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    return quotes.get_settings(db, p)


@router.put("/quotes/settings")
def quote_settings_save(body: dict, db: Session = Depends(get_db), p: Principal = Depends(need("settings"))):
    return quotes.put_settings(body, db, p)


@router.get("/quotes/{qid}/preview/{name}")
def quote_preview(qid: int, name: str, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    return quotes.preview(qid, name, db, p)


# ---------------------------------------------------------------- what to buy

@router.get("/shopping-list")
def shopping_list(include: str = "live", db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """What open orders, the print queue and the buffer of each product need that isn't here: `filament` and `parts`."""
    if include not in ("live", "all"):
        raise HTTPException(422, "include is live or all")
    plan = ops.planner(include, db, p)
    return {"filament": plan["filament"], "parts": plan["parts"]}


# ---------------------------------------------------------------- reports

@router.get("/reports")
def reports(days: int = 30, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The four reports of the web page in one answer: `farm` (failures, printers), `prints` (per color and tag),
    `filament` (where the figures come from) and `profit`. `profit.rows` holds
    the first 200, best first."""
    profit = farm.report_profit(days, db, p)
    prints = farm.report_prints(days, db, p)
    return {"days": days, "farm": farm.report_farm(days, db, p), "filament": farm.report_filament(days, db, p),
            "prints": {"colors": prints["colors"], "tags": prints["tags"]}, "profit": {**profit, "rows": profit["rows"][:200]}}
