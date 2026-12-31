"""Mobile API v1, running the farm from the phone (docs/mobile-api.md, Running the farm): a printer's controls, skipping
an object, the AMS (loading, drying), a printer's plug, moving and calibrating, the order of the queue, projects,
collections and removing files, timelapses, print history, and closing several alerts at once.

The farm does the work through its engine, as its own pages do. The checks that keep a print safe are made here, on the
printer's live state, so an app that is behind or a button pressed twice cannot get past them: nothing moves, loads,
homes or calibrates while a job is on the printer, paused ones included, and what ends a print asks first.

Permissions: view to look, farm_queue for the queue, projects and collections, farm_control for the printers and for
removing files. A printer outside the caller's list does not exist for them.
"""
import hashlib
import json
import re
import threading
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import Principal, need
from ..clients.base import ApiError
from ..clients.openprinthq_api import API
from ..config import settings
from ..db import get_db
from ..jobs import event
from ..models import FarmJob
from ..services import phone_controls as pc
from ..services import filament_mapping, phone_slicing, printer_access
from . import mobile_library as ml
from .loose_files import _known, _title

router = APIRouter(prefix="/api/mobile/v1", tags=["mobile"])
FEATURES = ("bulk", "controls", "objects", "load", "drying", "power", "motion", "queue_order", "projects", "collections",
            "remove_files", "timelapses", "history", "print_step", "print_again", "slice_check", "answer", "queue_printer", "shop", "web", "filament_library", "setup")
PENDING = "pending"
KEEP_VIDEOS = 8            # recordings kept for the phone's player


def features() -> list[str]:
    """What this hub's farm can do for the app beyond the first version, for GET /me."""
    from ..clients import farm
    from ..services import crafts
    laser = ["laser"] if "laser" in crafts.chosen() else []
    try:
        return (list(FEATURES) if farm().kind == "openprinthq" else ["bulk", "shop", "web"]) + laser
    except Exception:  # noqa: BLE001  (no farm yet)
        return ["bulk", "shop", "web", *laser]


def _farm():
    return ml._farm()


def _ask(call, *a, **k):
    return ml._ask(call, *a, **k)


def _e(method: str, path: str, **kw):
    kw.setdefault("retries", 1)
    return _ask(_farm().e, method, path, **kw)


def _live(db: Session, p: Principal, name: str) -> tuple[dict, dict]:
    """The farm's printer and its status right now; 404 for one that is not the caller's."""
    printer_access.require(db, p, name)
    pr = _ask(_farm()._by_name, name)
    printer_access.require(db, p, pr.get("name"))
    return pr, _e("GET", f"/printers/{int(pr['id'])}/status") or {}


def _online(pr: dict, s: dict):
    if not s.get("connected"):
        raise HTTPException(409, f"{pr['name']} is offline")


def _free(pr: dict, s: dict, what: str):
    _online(pr, s)
    if pc.in_print(s):
        raise HTTPException(409, f"{pr['name']} has a print on it: {what} has to wait until it is done")


def _did(db: Session, p: Principal, ref: str, text: str):
    event(db, ref, f"{text} (phone app)", actor=p.actor)
    db.commit()


# ---------------------------------------------------------------- one printer's controls

@router.get("/printers/{name}/controls")
def controls(name: str, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """What can be set on this printer, and how it stands: temperatures, speed, fans, filament, movement and its plug."""
    pr, s = _live(db, p, name)
    bambu, on = pc.family(pr) == "bambu", bool(s.get("connected"))
    note = pc.UNSIGNED if bambu and on and s.get("developer_mode") is False and s.get("signed_control") is not True else None
    return {"name": pr["name"], "family": pc.family(pr), "online": on, "printing": pc.in_print(s), "paused": str(s.get("state") or "").upper().startswith("PAUSE"),
            "job": s.get("subtask_name") or s.get("current_print"), "note": note, "may": {"control": "farm_control" in (p.get("perms") or [])},
            "temps": pc.temps(pr, s) if on else [], "speed": pc.speed(pr, s) if on else None, "fans": pc.fans(pr, s) if on else [],
            "air": pc.air(pr, s) if on else None, "filament": pc.filament(pr, s) if on else None, "motion": pc.motion(pr, s) if on else None,
            "objects": (pc.whole(s.get("printable_objects_count")) or 0) if on and pc.in_print(s) and bambu else 0, "power": _power(pr, s)}


class TempIn(BaseModel):
    key: str = Field(pattern=r"^(nozzle:\d|bed|chamber)$")
    target: int = Field(ge=0, le=pc.MAX_NOZZLE)
    confirm: bool = False


@router.post("/printers/{name}/temperature")
def set_temperature(name: str, body: TempIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Set one heater; 0 switches it off. While a job is on the printer it takes confirm, because it can spoil the print."""
    pr, s = _live(db, p, name)
    _online(pr, s)
    row = next((x for x in pc.temps(pr, s) if x["key"] == body.key), None)
    if not row or not row["can_set"]:
        raise HTTPException(400, f"{pr['name']} cannot set that over the network")
    if body.target > row["max"]:
        raise HTTPException(400, f"{row['label']} goes up to {row['max']} °C")
    if pc.in_print(s) and not body.confirm:
        raise HTTPException(409, f"{pr['name']} has a print on it, and this can spoil it")
    heater, _, i = body.key.partition(":")
    _e("POST", f"/printers/{int(pr['id'])}/temperature/{heater}", params={"target": body.target, **({"nozzle": int(i)} if i else {})})
    _did(db, p, "farm", f"{pr['name']}: {row['label'].lower()} set to {body.target} °C")
    return {"ok": True}


class SpeedIn(BaseModel):
    level: int = Field(ge=1, le=4)


@router.post("/printers/{name}/speed")
def set_speed(name: str, body: SpeedIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    pr, s = _live(db, p, name)
    _online(pr, s)
    if not pc.speed(pr, s):
        raise HTTPException(409, f"{pr['name']} takes a speed only while it prints")
    _e("POST", f"/printers/{int(pr['id'])}/print-speed", params={"mode": body.level})
    _did(db, p, "farm", f"{pr['name']}: print speed {dict(pc.SPEEDS)[body.level]}")
    return {"ok": True}


class FanIn(BaseModel):
    fan: str
    percent: int = Field(ge=0, le=100)


@router.post("/printers/{name}/fan")
def set_fan(name: str, body: FanIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    pr, s = _live(db, p, name)
    _online(pr, s)
    row = next((x for x in pc.fans(pr, s) if x["key"] == body.fan), None)
    if not row:
        raise HTTPException(400, f"{pr['name']} has no fan like that to set")
    _e("POST", f"/printers/{int(pr['id'])}/fan-speed", params={"fan": body.fan, "speed": body.percent})
    _did(db, p, "farm", f"{pr['name']}: {row['label'].lower()} fan {body.percent}%")
    return {"ok": True}


class AirIn(BaseModel):
    mode: str = Field(pattern="^(cooling|heating)$")


@router.post("/printers/{name}/air")
def set_air(name: str, body: AirIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Cooling draws air through the chamber; heating shuts the flap and moves it round."""
    pr, s = _live(db, p, name)
    _online(pr, s)
    if pc.air(pr, s) is None:
        raise HTTPException(400, f"{pr['name']} has no air flap to set")
    _e("POST", f"/printers/{int(pr['id'])}/airduct-mode", params={"mode": body.mode})
    _did(db, p, "farm", f"{pr['name']}: chamber air on {body.mode}")
    return {"ok": True}


# ---------------------------------------------------------------- skipping an object

@router.get("/printers/{name}/objects")
def plate_objects(name: str, reload: bool = False, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The objects of the running print and where they are on the plate. reload reads them from the printer again."""
    pr, _ = _live(db, p, name)
    return pc.objects(_e("GET", f"/printers/{int(pr['id'])}/print/objects", params={"reload": "true"} if reload else None) or {})


class SkipIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)


@router.post("/printers/{name}/objects/skip")
def skip_objects(name: str, body: SkipIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Leave these objects out of the rest of the print. A printer does not go back to one it has skipped."""
    pr, s = _live(db, p, name)
    _online(pr, s)
    now = pc.objects(_e("GET", f"/printers/{int(pr['id'])}/print/objects") or {})
    left = {o["id"]: o["name"] for o in now["objects"] if not o["skipped"]}
    ids = list(dict.fromkeys(body.ids))
    if not pc.in_print(s) or not now["printing"]:
        raise HTTPException(409, f"{pr['name']} is not printing")
    if any(i not in left for i in ids):
        raise HTTPException(409, "That is not on the plate any more, or it is skipped already")
    if len(ids) >= len(left):
        raise HTTPException(409, "That would leave nothing to print: stop the print instead")
    _e("POST", f"/printers/{int(pr['id'])}/print/skip-objects", json=ids)
    _did(db, p, "farm", f"{pr['name']}: skipped {', '.join(left[i] for i in ids)}"[:400])
    return {"skipped": ids}


# ---------------------------------------------------------------- filament: load, unload, dry

class LoadIn(BaseModel):
    tray: int = Field(ge=0, le=255)


@router.post("/printers/{name}/filament/load")
def filament_load(name: str, body: LoadIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Have the printer heat up and feed this slot's filament to the nozzle."""
    pr, s = _live(db, p, name)
    _free(pr, s, "loading filament")
    slot = pc.tray_ids(pr, s).get(body.tray)
    if not slot or not slot["material"]:
        raise HTTPException(409, "That slot is empty")
    if slot["by_hand"]:
        raise HTTPException(400, f"{pr['name']} can't load {slot['label']} by itself. Push the filament in by hand, or load it on the printer's screen.")
    _e("POST", f"/printers/{int(pr['id'])}/ams/load", params={"tray_id": body.tray})
    _did(db, p, "farm", f"{pr['name']}: loading {slot['name']} from {slot['label']}")
    return {"ok": True}


class UnloadIn(BaseModel):
    tray: int | None = Field(default=None, ge=0, le=255)


@router.post("/printers/{name}/filament/unload")
def filament_unload(name: str, body: UnloadIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Pull the filament back out of the nozzle. Without a slot, whatever is loaded."""
    pr, s = _live(db, p, name)
    _free(pr, s, "unloading filament")
    if not pc.filament(pr, s)["can_load"]:
        raise HTTPException(400, f"{pr['name']} does not unload filament over the network")
    slot = pc.tray_ids(pr, s).get(body.tray) if body.tray is not None else None
    if slot and slot["by_hand"]:
        raise HTTPException(400, f"{pr['name']} can't unload {slot['label']} by itself. Unload it on the printer's screen.")
    _e("POST", f"/printers/{int(pr['id'])}/ams/unload", params={"tray_id": body.tray} if body.tray is not None else None)
    _did(db, p, "farm", f"{pr['name']}: unloading filament")
    return {"ok": True}


def _dryer(pr: dict, s: dict, unit: int) -> tuple[dict, dict]:
    u = next((x for x in pc.filament(pr, s)["units"] if x["id"] == unit), None)
    if not u or not u["dry"]:
        raise HTTPException(400, "That unit cannot dry filament")
    return u, u["dry"]


class DryIn(BaseModel):
    unit: int = Field(ge=0, le=255)
    temp: int = Field(ge=pc.DRY_MIN, le=pc.DRY_MAX_HT)
    hours: int = Field(ge=1, le=24)
    filament: str = Field(default="", max_length=40)


@router.post("/printers/{name}/drying/start")
def drying_start(name: str, body: DryIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    pr, s = _live(db, p, name)
    _online(pr, s)
    u, d = _dryer(pr, s, body.unit)
    if d["on"]:
        raise HTTPException(409, f"{u['label']} is drying already")
    if d["blocked"]:
        raise HTTPException(409, d["blocked"])
    if body.temp > d["max"]:
        raise HTTPException(400, f"{u['label']} dries at up to {d['max']} °C")
    _e("POST", f"/printers/{int(pr['id'])}/drying/start", params={"ams_id": body.unit, "temp": body.temp, "duration": body.hours,
                                                                  "filament": body.filament or d["suggest"]["filament"], "rotate_tray": "false"})
    _did(db, p, "farm", f"{pr['name']}: {u['label']} drying at {body.temp} °C for {body.hours} h")
    return {"ok": True}


class DryStopIn(BaseModel):
    unit: int = Field(ge=0, le=255)


@router.post("/printers/{name}/drying/stop")
def drying_stop(name: str, body: DryStopIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    pr, s = _live(db, p, name)
    _online(pr, s)
    u, _ = _dryer(pr, s, body.unit)
    _e("POST", f"/printers/{int(pr['id'])}/drying/stop", params={"ams_id": body.unit})
    _did(db, p, "farm", f"{pr['name']}: {u['label']} stopped drying")
    return {"ok": True}


DRYING = {"between_prints": "queue_drying_enabled", "wait_for_it": "queue_drying_block", "when_idle": "ambient_drying_enabled",
          "while_printing": "print_drying_enabled"}


@router.get("/drying")
def drying_settings(p: Principal = Depends(need("view"))):
    """The farm's automatic drying, for every printer with an AMS that dries."""
    s = _e("GET", "/settings/") or {}
    return {**{k: bool(s.get(f)) for k, f in DRYING.items()}, "humid_minutes": pc.whole(s.get("ambient_drying_sustained_minutes")) or 0,
            "may": {"change": "farm_control" in (p.get("perms") or [])}}


class DryingIn(BaseModel):
    between_prints: bool | None = None
    wait_for_it: bool | None = None
    when_idle: bool | None = None
    while_printing: bool | None = None


@router.put("/drying")
def drying_change(body: DryingIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    printer_access.require_all(db, p)
    want = {DRYING[k]: v for k, v in body.model_dump().items() if v is not None}
    if not want:
        raise HTTPException(400, "nothing to change")
    _e("PATCH", "/settings/", json=want)
    _did(db, p, "farm", "Automatic drying: " + ", ".join(f"{k.replace('_', ' ')} {'on' if v else 'off'}" for k, v in body.model_dump().items() if v is not None))
    return drying_settings(p)


# ---------------------------------------------------------------- moving, homing, calibrating

class MoveIn(BaseModel):
    axis: str = Field(pattern="^[xyz]$")
    mm: float


@router.post("/printers/{name}/move")
def move(name: str, body: MoveIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """One step of the head (x, y) or of the bed (z: more is further from the nozzle), in the farm page's own steps.
    A Bambu printer does not stop such a move at the end of its travel, so there are no longer ones."""
    pr, s = _live(db, p, name)
    m = pc.motion(pr, s)
    if not m["move"]:
        raise HTTPException(400, f"{pr['name']} does not move over the network")
    if abs(body.mm) not in m["z" if body.axis == "z" else "xy"]:
        raise HTTPException(400, "That is not one of the steps")
    _free(pr, s, "moving it")
    pid = int(pr["id"])
    if body.axis == "z":
        _e("POST", f"/printers/{pid}/bed-jog", params={"distance": body.mm})
    else:
        _e("POST", f"/printers/{pid}/xy-jog", params={"x": body.mm if body.axis == "x" else 0, "y": body.mm if body.axis == "y" else 0})
    return {"ok": True}


class ExtrudeIn(BaseModel):
    mm: float
    side: int | None = Field(default=None, ge=0, le=1)


@router.post("/printers/{name}/extrude")
def extrude(name: str, body: ExtrudeIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Push filament through the nozzle, or pull it back (less than 0). Only with a hot nozzle."""
    pr, s = _live(db, p, name)
    m = pc.motion(pr, s)
    if not m["extrude"]:
        raise HTTPException(400, f"{pr['name']} does not extrude over the network")
    if abs(body.mm) not in m["extrude_mm"]:
        raise HTTPException(400, "That is not one of the steps")
    _free(pr, s, "extruding")
    side = body.side if m["sides"] else None
    hot = pc.nozzle_temp(pr, s, side)
    if hot < pc.MIN_EXTRUDE:
        raise HTTPException(409, f"The nozzle is at {hot} °C. Heat it to at least {pc.MIN_EXTRUDE} °C first")
    pid = int(pr["id"])
    if side is not None and side != m["side"]:
        _e("POST", f"/printers/{pid}/select-extruder", params={"extruder": side})
    _e("POST", f"/printers/{pid}/extruder-jog", params={"distance": body.mm})
    return {"ok": True}


class HomeIn(BaseModel):
    hotend: int | None = Field(default=None, ge=0, le=15)


@router.post("/printers/{name}/home")
def home(name: str, body: HomeIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Home every axis. An H3C or P3C homes on a hotend: when the farm has not seen which one it used last, the answer
    is needs_hotend with the ones in its rack, and nothing has moved."""
    pr, s = _live(db, p, name)
    if not pc.can(pr, "home"):
        raise HTTPException(400, f"{pr['name']} does not home over the network")
    _free(pr, s, "homing")
    try:
        r = _farm().e("POST", f"/printers/{int(pr['id'])}/home-axes", retries=1, params={"axes": "all", **({"hotend": body.hotend} if body.hotend is not None else {})}) or {}
    except ApiError as e:
        if e.status == 409 and ("hotend_needed" in e.message or "hotend_not_in_rack" in e.message) and pc.hotends(s):
            return {"ok": False, "needs_hotend": True, "hotends": pc.hotends(s)}
        raise HTTPException(e.status if e.status in (400, 404, 409) else 502, ml._said(e))
    _did(db, p, "farm", f"{pr['name']}: homing")
    return {"ok": True, "message": r.get("message") if r.get("pickup") else None}


class CalibrateIn(BaseModel):
    routines: list[str] = Field(min_length=1, max_length=10)


@router.post("/printers/{name}/calibrate")
def calibrate(name: str, body: CalibrateIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    pr, s = _live(db, p, name)
    known = {r["key"]: r["name"] for r in pc.motion(pr, s)["calibrate"]}
    if any(r not in known for r in body.routines):
        raise HTTPException(400, f"{pr['name']} has no such calibration")
    _free(pr, s, "calibrating")
    _e("POST", f"/printers/{int(pr['id'])}/calibration", params={r: "true" for r in body.routines})
    _did(db, p, "farm", f"{pr['name']}: calibrating ({', '.join(known[r].lower() for r in body.routines)})")
    return {"ok": True}


# ---------------------------------------------------------------- the printer's plug

def _plug(pid: int) -> dict | None:
    try:
        return _farm().e("GET", f"/smart-plugs/by-printer/{pid}", retries=1) or None
    except ApiError:
        return None


def _power(pr: dict, s: dict) -> dict | None:
    g = _plug(int(pr["id"]))
    if not g or not g.get("id"):
        return None
    try:
        st = _farm().e("GET", f"/smart-plugs/{int(g['id'])}/status", retries=1) or {}
    except ApiError:
        st = {}
    en, said = st.get("energy") or {}, str(st.get("state") or "").upper()
    feeds = g.get("controls_printer_power") is not False
    hot = pc.nozzle_temp(pr, s) if s.get("connected") else 0
    warn = None
    if feeds and pc.in_print(s):
        warn = f"{pr['name']} has a print on it. Switching it off ends that print, and it cannot be resumed."
    elif feeds and hot >= 50:
        warn = f"The nozzle is still at {hot} °C, and its fan stops with the power. Let it cool down first."
    return {"id": g["id"], "name": g.get("name") or "Plug", "device": st.get("device_name"), "reachable": bool(st.get("reachable")), "on": {"ON": True, "OFF": False}.get(said),
            "can_switch": g.get("plug_type") != "mqtt", "feeds_printer": feeds, "watts": en.get("power"), "kwh_today": en.get("today"), "warning": warn}


class PowerIn(BaseModel):
    on: bool
    confirm: bool = False


@router.post("/printers/{name}/power")
def power(name: str, body: PowerIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Switch the printer's plug. Off takes confirm while a job is on the printer or its nozzle is hot."""
    pr, s = _live(db, p, name)
    g = _power(pr, s)
    if not g:
        raise HTTPException(404, f"{pr['name']} has no plug set up")
    if not g["can_switch"]:
        raise HTTPException(400, f"{g['name']} only reports, it does not switch")
    if not body.on and g["warning"] and not body.confirm:
        raise HTTPException(409, g["warning"])
    _e("POST", f"/smart-plugs/{int(g['id'])}/control", json={"action": "on" if body.on else "off", **({"force": True} if body.confirm and not body.on else {})})
    _did(db, p, "farm", f"{pr['name']}: {g['name']} switched {'on' if body.on else 'off'}")
    return {"ok": True}


# ---------------------------------------------------------------- the order of the queue

def queue_places() -> dict[str, dict]:
    """Where each waiting job stands in the farm's queue, for GET /queue: {job id: {"position", "held"}}."""
    return {str(i["id"]): {"position": n, "held": bool(i.get("manual_start"))} for n, i in enumerate(_waiting(), 1)}


def _waiting() -> list[dict]:
    rows = [i for i in _farm().e("GET", "/queue/", retries=1) or [] if i.get("status") == PENDING]
    return sorted(rows, key=lambda i: (-_prio(i), i.get("position") or 0, i.get("id") or 0))


def _prio(i: dict) -> int:
    v = pc.whole(i.get("priority"))
    return 50 if v is None else v


def _mine(db: Session, p: Principal, rows: list[dict]) -> list[dict]:
    return printer_access.visible_items(db, p, rows, name_fields=("printer_name",)) or []


def _place(db: Session, p: Principal, job: int, order: list[int], what: str) -> dict:
    """Put the caller's waiting jobs in this order. The farm takes a higher priority first, so a job moved past one of
    another priority takes that one's."""
    rows = _ask(_waiting)
    mine = {i["id"] for i in _mine(db, p, rows)}
    if job not in mine:
        raise HTTPException(409, "That job is not waiting any more")
    ids = [i for i in dict.fromkeys(order) if i in mine]
    ids += [i["id"] for i in rows if i["id"] in mine and i["id"] not in ids]      # one that came in meanwhile keeps to the end
    turn = iter(ids)
    now = [next(turn) if i["id"] in mine else i["id"] for i in rows]
    prio, at = {i["id"]: _prio(i) for i in rows}, now.index(job)
    was = prio[job]
    after = max((prio[i] for i in now[at + 1:]), default=0)
    before = min((prio[i] for i in now[:at]), default=100)
    new = min(max(was, after), max(before, after))
    if new != was:
        _e("PATCH", f"/queue/{job}", json={"priority": new})
        fj = db.execute(select(FarmJob).where(FarmJob.external_id == str(job))).scalar()
        if fj:
            fj.priority = new
    _e("POST", "/queue/reorder", json={"items": [{"id": i, "position": n} for n, i in enumerate(now, 1)]})
    title = next((i.get("library_file_name") or i.get("archive_name") for i in rows if i["id"] == job), None) or f"Job {job}"
    _did(db, p, "farm:queue", f"{title}: {what}")
    return {"ok": True, "priority": new, "changed_priority": new != was}


class OrderIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=1000)
    moved: int


@router.put("/queue/order")
def queue_order(body: OrderIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """The waiting jobs in their new order, and the one that was moved."""
    return _place(db, p, body.moved, body.ids, "moved in the queue")


@router.post("/queue/{job_id}/next")
def queue_next(job_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """To the front: the farm starts it as soon as a printer it can run on is free and its plate is clear."""
    return _place(db, p, job_id, [job_id], "moved to the front of the queue")


class PrinterIn(BaseModel):
    printer_id: int | None = None                # none: the first free printer of the model it was sliced for


def _waits(db: Session, p: Principal, job: int) -> dict:
    row = next((i for i in _mine(db, p, _ask(_waiting)) if i["id"] == job), None)
    if not row:
        raise HTTPException(409, "That job is not waiting any more")
    return row


def _source_needs(row: dict) -> list[dict]:
    """The filaments a waiting job's file uses, each with the nozzle it was sliced for; none when the farm can't say."""
    path = f"/library/files/{row['library_file_id']}" if row.get("library_file_id") else f"/archives/{row['archive_id']}" if row.get("archive_id") else None
    if not path:
        return []
    try:
        return (_farm().e("GET", f"{path}/filament-requirements", retries=1, params={"plate_id": row["plate_id"]} if row.get("plate_id") else None) or {}).get("filaments") or []
    except ApiError:
        return []


def _why_not(row: dict, printer: dict, needs: list[dict]) -> str | None:
    """Why a waiting job can't go to this printer, or None. The farm looks at the filament when the job's turn comes."""
    if row.get("printer_id") == printer["id"]:
        return None
    if row.get("variants"):
        return "This job has a file for more than one model, so the farm picks its printer"
    if phone_slicing.runs_on(row.get("sliced_for_model"), printer) is False:
        return f"This was sliced for the {row['sliced_for_model']}, not for {printer['name']}"
    try:
        return filament_mapping.nozzle_problem(printer["name"], needs, _farm().e("GET", f"/printers/{printer['id']}/nozzles", retries=1) or {}, row.get("nozzle_diameter"))
    except ApiError:
        return None                              # the farm looks again before it starts anything


def _any_of(db: Session, p: Principal, row: dict, fits: int) -> dict:
    model = row.get("sliced_for_model")
    return {"can": bool(model and fits > 1 and not row.get("variants") and printer_access.allowed(db, p) is None), "model": model}


@router.get("/queue/{job_id}/printers")
def queue_printers(job_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The printers a waiting job could go to, and why the others can't take it."""
    row = _waits(db, p, job_id)
    needs = _source_needs(row)
    out = [{"id": x["id"], "name": x["name"], "why": _why_not(row, x, needs)} for x in ml._printers(db, p)]
    return {"printer": row.get("printer_id"), "printers": [{**x, "fits": not x["why"]} for x in out],
            "any": _any_of(db, p, row, sum(1 for x in out if not x["why"]))}


@router.post("/queue/{job_id}/printer")
def queue_printer(job_id: int, body: PrinterIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Give a waiting job to a printer, or to the first free one of its model. 409 with the reason when it can't print
    there; it stays where it was then. What was picked for the old printer's spools goes with that printer."""
    row, printer = _waits(db, p, job_id), None
    if body.printer_id is None:
        if not _any_of(db, p, row, 2)["can"]:
            raise HTTPException(409, "Choose a printer for this job")
        to = {"printer_id": None, "target_model": row["sliced_for_model"], "target_group_id": None}
    else:
        printer = ml._printer(db, p, body.printer_id)
        why = _why_not(row, printer, _source_needs(row))
        if why:
            raise HTTPException(409, why)
        to = {"printer_id": printer["id"], "target_model": None, "target_group_id": None}
    where = printer["name"] if printer else f"any {row['sliced_for_model']}"
    if printer is None or row.get("printer_id") != printer["id"]:
        try:
            _farm().e("PATCH", f"/queue/{job_id}", retries=1, json=to)
        except ApiError as e:
            if e.status == 409:
                raise HTTPException(409, "The farm is starting this job right now, so it can't be moved")
            raise HTTPException(e.status if e.status in (400, 403, 404) else 502, ml._said(e))
        fj = db.execute(select(FarmJob).where(FarmJob.external_id == str(job_id))).scalar()
        if fj:
            fj.printer_name = printer["name"] if printer else None
        _did(db, p, "farm:queue", f"{row.get('library_file_name') or row.get('archive_name') or f'Job {job_id}'}: given to {where}")
    return {"ok": True, "printer": printer["name"] if printer else None, "any": None if printer else row["sliced_for_model"]}


class ReleaseIn(BaseModel):
    anyway: bool = False                         # go on with too little filament
    yes: list[str] | None = None                 # the questions answered with yes: "printers", "plate". Apps before 0.35.2 don't send it


def _short(e: ApiError) -> str:
    try:
        d = json.loads(e.message).get("detail")
        if isinstance(d, dict) and d.get("deficit"):
            return "Not enough filament: " + "; ".join(
                f"{x.get('filament_type') or 'slot ' + str(x.get('slot_id'))} needs {round(x.get('required_grams') or 0)} g"
                + (f", {round(x['remaining_grams'])} g left" if x.get("remaining_grams") is not None else "") for x in d["deficit"])
        if isinstance(d, dict) and d.get("code") == "unmatched_filament":
            return "The printer does not have the filament this job needs"
    except (ValueError, AttributeError, TypeError):
        pass
    if "insufficient_filament" in e.message:
        return "There is not enough filament for this job"
    return "The printer does not have the filament this job needs" if "unmatched_filament" in e.message else ml._said(e)


_WAITS = ("busy", "plate not cleared")           # a printer with nothing but these takes the job when its turn comes


def _ask_first(db: Session, p: Principal, job_id: int) -> list[tuple[str, str]]:
    """What to ask before a held job goes, as the hub's own Release does: (what, why) for each. "printers": none can take
    it now. "plate": the farm doesn't wait for a cleared plate, so it would start on what is still there."""
    asks = []
    rows = [(x, [str(r) for r in x.get("reasons") or []]) for x in (_e("GET", f"/queue/{job_id}/preflight") or {}).get("printers") or []]
    if rows and not any(all(r.lower() in _WAITS for r in why) for _, why in rows):
        mine = {x.get("printer_id") for x in printer_access.visible_items(db, p, [x for x, _ in rows], name_fields=("name",)) or []}
        said = [f"{x['name']}: {', '.join(r for r in why if r.lower() not in _WAITS)}" for x, why in rows if x.get("printer_id") in mine]
        asks.append(("printers", "No printer can take it right now" + (". " + "; ".join(said) if said else "")))
    full = [x["name"] for x, why in rows if "plate not cleared" in [r.lower() for r in why]]
    if full and all(why for _, why in rows) and not (_e("GET", "/settings/") or {}).get("require_plate_clear"):
        plates = f"The plate of {full[0]} isn't" if len(full) == 1 else f"The plates of {', '.join(full[:-1])} and {full[-1]} aren't"
        asks.append(("plate", f"{plates} marked as cleared. The print would start on top of what is still there"))
    return asks


@router.post("/queue/{job_id}/release")
def queue_release(job_id: int, body: ReleaseIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Let a held job go. 409 with the reason, and in "ask" what to send in `yes` to go on, when no printer can take it now
    or its plate isn't cleared; 409 with "ask": "filament" when the loaded filament falls short, which `anyway` accepts.
    An app that doesn't send `yes` can't answer about the plate, so there the job stays held."""
    row = next((i for i in _mine(db, p, _ask(_waiting)) if i["id"] == job_id), None)
    if not row:
        raise HTTPException(409, "That job is not waiting any more")
    old = body.yes is None
    yes = (["printers"] if body.anyway else []) if old else body.yes
    for what, why in _ask_first(db, p, job_id):
        if what in yes:
            continue
        if old and "filament" not in why:        # on that word an older app asks by itself, and sends anyway
            why += ". It stays held. " + ("Clear the plate first, or release it on the hub's Queue page" if what == "plate"
                                          else "To put it in line anyway, release it on the hub's Queue page")
        raise HTTPException(409, {"detail": why, "ask": what})
    try:
        _farm().e("POST", f"/queue/{job_id}/start", retries=1, params={"skip_filament_check": "true"} if body.anyway else None)
    except ApiError as e:
        short = _short(e)
        if e.status == 409 and not old and not body.anyway and "filament" in short.lower():
            raise HTTPException(409, {"detail": short, "ask": "filament"})
        raise HTTPException(e.status if e.status in (400, 403, 404, 409) else 502, short)
    _did(db, p, "farm:queue", f"{row.get('library_file_name') or row.get('archive_name') or f'Job {job_id}'}: released")
    return {"ok": True}


# ---------------------------------------------------------------- projects

def _project(row: dict) -> dict:
    return {"id": row.get("id"), "name": row.get("name"), "description": row.get("description"), "color": row.get("color"), "status": row.get("status") or "active",
            "target": row.get("target_count") or row.get("target_parts_count"), "done": row.get("completed_count") or 0, "failed": row.get("failed_count") or 0,
            "waiting": row.get("queue_count") or 0}


@router.get("/projects")
def projects(_: Principal = Depends(need("view"))):
    rows = _e("GET", "/projects/") or []
    return {"projects": [_project(r) for r in rows if not r.get("is_template") and str(r.get("status") or "").lower() != "archived"]}


def _versions(pid: int) -> list[dict]:
    """The project's versions with their sliced files, newest first."""
    out = []
    for v in (_e("GET", f"/projects/{pid}/versions") or {}).get("versions") or []:
        files = [{"id": f.get("id"), "title": _title(ml.SLICED.sub("", f.get("filename") or "")), "filename": f.get("filename"), "sliced_for": f.get("sliced_for_model"),
                  "time_s": f.get("print_time_seconds"), "grams": f.get("filament_used_grams")} for f in v.get("files") or [] if f.get("sliced")]
        out.append({"id": v.get("folder_id"), "name": v.get("name"), "at": ml._utc(v.get("created_at")), "files": files,
                    "models": sum(1 for f in v.get("files") or [] if not f.get("sliced"))})
    return out


@router.get("/projects/{pid}")
def project(pid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """One project: its versions with the plates that can be queued, its parts list and its waiting jobs."""
    d = _e("GET", f"/projects/{pid}") or {}
    st = d.get("stats") or {}
    versions, printers = _versions(pid), ml._printers(db, p)
    for v in versions[:3]:                       # the plates of older versions are asked for when one is opened
        for f in v["files"]:
            _with_plates(f, printers)
    parts = [{"id": b.get("id"), "name": b.get("name"), "need": b.get("quantity_needed") or 1, "have": b.get("quantity_acquired") or 0} for b in _e("GET", f"/projects/{pid}/bom") or []]
    waiting = [i for i in _mine(db, p, _e("GET", f"/projects/{pid}/queue") or []) if i.get("status") in (PENDING, "printing")]
    return {"id": d.get("id"), "name": d.get("name"), "description": d.get("description"), "color": d.get("color"), "status": d.get("status") or "active",
            "target": d.get("target_count") or d.get("target_parts_count"), "done": st.get("completed_prints") or 0, "failed": st.get("failed_prints") or 0,
            "hours": st.get("total_print_time_hours") or 0, "grams": st.get("total_filament_grams") or 0, "versions": versions, "parts": parts,
            "jobs": [{"id": i.get("id"), "name": i.get("library_file_name") or i.get("archive_name"), "status": i.get("status"), "printer": i.get("printer_name")} for i in waiting],
            "may": {"queue": "farm_queue" in (p.get("perms") or [])}}


def _with_plates(f: dict, printers: list[dict]):
    plates = []
    if str(f["filename"] or "").lower().endswith(".3mf"):
        try:
            plates = ml._plates(_farm().e("GET", f"/library/files/{int(f['id'])}/plates", retries=1) or {})
        except ApiError:
            pass
    f["plates"] = plates if len(plates) > 1 else []
    f["has_picture"] = bool(plates and plates[0]["has_picture"])
    f["printers"] = [{"id": x["id"], "name": x["name"]} for x in printers if phone_slicing.runs_on(f["sliced_for"], x) is not False]


@router.get("/projects/{pid}/versions/{vid}")
def project_version(pid: int, vid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    v = next((v for v in _versions(pid) if v["id"] == vid), None)
    if not v:
        raise HTTPException(404, "That version is not in the project any more")
    printers = ml._printers(db, p)
    for f in v["files"]:
        _with_plates(f, printers)
    return v


class PlateIn(BaseModel):
    file_id: int
    plate: int | None = Field(default=None, ge=1, le=500)


class ProjectQueueIn(BaseModel):
    plates: list[PlateIn] = Field(min_length=1, max_length=100)
    printer_id: int | None = None                # none: the first free printer of the model it was sliced for
    copies: int = Field(default=1, ge=1, le=50)
    hold: bool = False


@router.post("/projects/{pid}/queue")
def project_queue(pid: int, body: ProjectQueueIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Queue plates of a project, one job for each. hold leaves them waiting for Release."""
    files = {f["id"]: f for v in _versions(pid) for f in v["files"]}
    if any(x.file_id not in files for x in body.plates):
        raise HTTPException(404, "That file is not in the project any more")
    printer = ml._printer(db, p, body.printer_id) if body.printer_id is not None else None
    if not printer and printer_access.allowed(db, p) is not None:
        raise HTTPException(400, "Choose one of your printers")
    for x in body.plates:
        f = files[x.file_id]
        if printer and phone_slicing.runs_on(f["sliced_for"], printer) is False:
            raise HTTPException(409, f"{f['title']} was sliced for {f['sliced_for']}, not for {printer['name']}")
        if not printer and not f["sliced_for"]:
            raise HTTPException(409, f"{f['title']} does not say which printer it was sliced for: choose one")
    queued, failed = [], []
    for x in body.plates:
        f = files[x.file_id]
        job = {"library_file_id": x.file_id, "project_id": pid, "quantity": body.copies, **({"plate_id": x.plate} if x.plate else {}), **({"manual_start": True} if body.hold else {}),
               **({"printer_id": printer["id"]} if printer else {"target_model": f["sliced_for"]})}
        try:
            queued.append((_farm().e("POST", "/queue/", json=job, retries=1) or {}).get("id"))
        except ApiError as e:
            failed.append({"file_id": x.file_id, "plate": x.plate, "why": ml._said(e)})
    if not queued:
        raise HTTPException(409, failed[0]["why"])
    _did(db, p, "farm:queue", f"{len(queued)} plate(s) of project {pid} queued" + (f" for {printer['name']}" if printer else "") + (", held" if body.hold else ""))
    return {"queued": len(queued), "failed": failed}


class PartIn(BaseModel):
    have: int = Field(ge=0, le=100000)


@router.patch("/projects/{pid}/parts/{item}")
def project_part(pid: int, item: int, body: PartIn, _: Principal = Depends(need("farm_queue"))):
    """How many of a part on the project's list are there."""
    _e("PATCH", f"/projects/{pid}/bom/{item}", json={"quantity_acquired": body.have})
    return {"ok": True}


# ---------------------------------------------------------------- the library: collections, removing files

def collections() -> list[dict]:
    """The farm library's tags. A file stays where it is and can be in several, so the hub's own pages keep showing it."""
    try:
        return sorted(({"id": t.get("id"), "name": t.get("name"), "count": t.get("file_count") or 0} for t in _farm().e("GET", "/library/tags", retries=1) or []),
                      key=lambda t: str(t["name"]).lower())
    except ApiError:
        return []


class CollectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@router.post("/library/collections")
def collection_new(body: CollectionIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(400, "Give it a name")
    t = _e("POST", "/library/tags", json={"name": name}) or {}
    _did(db, p, "farm:library", f"Collection {name} made")
    return {"id": t.get("id"), "name": t.get("name") or name, "count": 0}


@router.delete("/library/collections/{cid}")
def collection_delete(cid: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """The collection goes; its files stay in the library."""
    _ask(_farm().request, "DELETE", f"{API}/library/tags/{cid}", retries=1, expect_json=False)
    _did(db, p, "farm:library", f"Collection {cid} removed")
    return {"ok": True}


class FilesIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)


class SortIn(FilesIn):
    put_in: bool = True


@router.post("/library/collections/{cid}/files")
def collection_files(cid: int, body: SortIn, _: Principal = Depends(need("farm_queue"))):
    """Put files in a collection, or take them out of it."""
    _e("POST", "/library/tags/bulk-assign", json={"file_ids": body.ids, "tag_ids": [cid], "action": "add" if body.put_in else "remove"})
    return {"ok": True}


@router.post("/library/remove")
def remove_files(body: FilesIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Move loose files to the farm's trash. One that belongs to a model or that a job still needs stays, with why."""
    known, listed = _known(db), {f.get("id"): f for f in ml._files()}
    wanted: dict = defaultdict(int)
    for i in _e("GET", "/queue/") or []:
        if i.get("status") in (PENDING, "printing"):
            wanted[i.get("library_file_id")] += 1
    removed, kept = [], []
    for i in dict.fromkeys(body.ids):
        f = listed.get(i)
        k = known.get(str(i))
        if not f:
            why = "it is not in the library any more"
        elif k:
            why = f"it belongs to {k['code']} {k['name']}" if "code" in k else f"it belongs to quote {k['quote']}"
        elif wanted.get(i):
            why = "a job in the queue needs it"
        else:
            try:
                _farm().delete_library_file(i)
                removed.append(i)
                continue
            except ApiError as e:
                why = ml._said(e)
        kept.append({"id": i, "title": _title((f or {}).get("filename") or f"File {i}"), "why": why})
    if removed:
        _did(db, p, "farm:library", "Removed from the library: " + ", ".join(str(listed[i].get("filename")) for i in removed)[:400])
    return {"removed": removed, "kept": kept}


# ---------------------------------------------------------------- timelapses

def _names() -> dict:
    return {x.get("id"): x.get("name") for x in _ask(_farm()._printers_raw)}


def _archive(db: Session, p: Principal, aid: int) -> dict:
    a = _e("GET", f"/archives/{aid}") or {}
    if not _seen(db, p, [{"printer_id": a.get("printer_id")}]):
        raise HTTPException(404, "no such print")
    return a


def _seen(db: Session, p: Principal, rows: list[dict]) -> list[dict]:
    """The rows on the caller's printers. One whose printer is gone from the farm shows only to people with every one."""
    keys = printer_access.allowed(db, p)
    return rows if keys is None else [r for r in rows if str(r.get("printer_id")) in keys]


def _print_title(name: str | None) -> str:
    return _title(ml.SLICED.sub("", (name or "").strip())) if (name or "").strip() else "Print"


@router.get("/timelapses")
def timelapses(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Recorded prints, newest first."""
    names = _names()
    rows = [a for a in _seen(db, p, _e("GET", "/archives/", params={"limit": 500}) or []) if a.get("timelapse_path")]
    out = [{"id": a["id"], "title": _print_title(a.get("print_name") or a.get("filename")), "printer": names.get(a.get("printer_id")) or a.get("printer_name"),
            "at": ml._utc(a.get("completed_at") or a.get("created_at")), "has_picture": bool(a.get("thumbnail_path")),
            "plays": str(a["timelapse_path"]).lower().endswith(".mp4")} for a in rows]
    return {"timelapses": sorted(out, key=lambda a: a["at"] or "", reverse=True)}


_fetching = threading.Lock()


@router.get("/timelapses/{aid}/video")
def timelapse_video(aid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The recording. A phone's player asks for it in parts, which the farm's own address does not answer, so the hub
    keeps the last few it was asked for and serves the parts from there."""
    a = _archive(db, p, aid)
    if not a.get("timelapse_path"):
        raise HTTPException(404, "That print has no timelapse")
    said = str(a["timelapse_path"]).lower()
    ext = "avi" if said.endswith(".avi") else "mkv" if said.endswith(".mkv") else "mp4"
    keep = Path(settings().data_dir) / "timelapses"
    keep.mkdir(parents=True, exist_ok=True)
    # Named by a hash, so nothing the farm or a caller says becomes a path; another recording of the print is another name.
    dst = keep / f"{hashlib.sha256(f'{aid} {said}'.encode()).hexdigest()}.{ext}"
    with _fetching:
        if not dst.exists():
            part = dst.with_suffix(".part")
            with _farm().client.stream("GET", f"{API}/archives/{aid}/timelapse") as r:
                if r.status_code >= 400:
                    raise HTTPException(404 if r.status_code == 404 else 502, "The farm did not send the recording")
                with open(part, "wb") as out:
                    for chunk in r.iter_bytes(1 << 20):
                        out.write(chunk)
            part.replace(dst)
        dst.touch()
        for old in sorted((f for f in keep.iterdir() if f.is_file()), key=lambda f: f.stat().st_mtime, reverse=True)[KEEP_VIDEOS:]:
            old.unlink(missing_ok=True)
    return FileResponse(dst, media_type={"mp4": "video/mp4", "avi": "video/x-msvideo"}.get(ext, "video/x-matroska"),
                        headers={"Cache-Control": "private, max-age=300"})


# ---------------------------------------------------------------- what was printed

@router.get("/prints/{aid}/picture")
def print_picture(aid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    _archive(db, p, aid)
    return _image(f"/archives/{aid}/thumbnail")


@router.get("/prints/{aid}/photos/{name}")
def print_photo(aid: int, name: str, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """A photo the farm took when the print ended."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,120}\.(jpg|jpeg|png)", name):
        raise HTTPException(404, "no such photo")
    _archive(db, p, aid)
    return _image(f"/archives/{aid}/photos/{name}")


def _image(path: str) -> Response:
    r = _ask(_farm().request, "GET", API + path, retries=1, expect_json=False)
    kind = r.headers.get("content-type") or ""
    if not kind.startswith("image/") or "svg" in kind:
        raise HTTPException(404, "no picture")
    return Response(r.content, media_type=kind, headers={"Cache-Control": "private, max-age=3600"})


RESULT = {"completed": "done", "failed": "failed", "aborted": "failed"}


def _entry(x: dict, names: dict) -> dict:
    photos = [n for n in x.get("photos") or [] if isinstance(n, str)]
    return {"id": x.get("id"), "print": x.get("archive_id"), "title": _print_title(x.get("print_name")), "printer": names.get(x.get("printer_id")) or x.get("printer_name"),
            "result": RESULT.get(str(x.get("status")), "stopped"), "started_at": ml._utc(x.get("started_at")), "ended_at": ml._utc(x.get("completed_at") or x.get("created_at")),
            "time_s": x.get("duration_seconds"), "material": x.get("filament_type"), "colors": [c for c in (pc.color(y.strip()) for y in str(x.get("filament_color") or "").split(",")) if c],
            "grams": x.get("filament_used_grams"), "cost": x.get("cost"), "reason": x.get("failure_reason"), "notes": x.get("notes"),
            "has_picture": bool(x.get("thumbnail_path") and x.get("archive_id")), "photo": photos[-1] if photos and x.get("archive_id") else None,
            "timelapse": bool(x.get("timelapse_path") and x.get("archive_id"))}


def _log(db: Session, p: Principal, printer: str | None, **params) -> list[dict]:
    if printer:
        printer_access.require(db, p, printer)
        params["printer_id"] = int(_ask(_farm()._by_name, printer)["id"])
    rows, at = [], 0
    while True:
        got = (_e("GET", "/print-log/", params={**params, "limit": 500, "offset": at}) or {}).get("items") or []
        rows += got
        at += len(got)
        if len(got) < 500 or at >= 10000:
            return _seen(db, p, rows)


@router.get("/history")
def history(printer: str | None = None, days: int = 90, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Finished prints, newest first (300 at most), and what they add up to over the days asked for (0: since the start)."""
    since = datetime.now(timezone.utc) - timedelta(days=min(days, 3650)) if days > 0 else None
    rows = _log(db, p, printer, **({"date_from": since.replace(tzinfo=None).isoformat(timespec="seconds")} if since else {}))
    names = _names()
    prints = [_entry(x, names) for x in rows]
    prints.sort(key=lambda x: x["ended_at"] or "", reverse=True)
    cur = "USD"
    try:
        cur = (_farm().e("GET", "/settings/ui-flags", retries=1) or {}).get("currency") or cur
    except ApiError:
        pass
    return {"days": days, "prints": prints[:300], "currency": cur, **_sums(prints)}


def _sums(prints: list[dict]) -> dict:
    def add(rows):
        done, bad = sum(x["result"] == "done" for x in rows), sum(x["result"] == "failed" for x in rows)
        return {"prints": len(rows), "done": done, "failed": bad, "stopped": len(rows) - done - bad, "hours": round(sum(x["time_s"] or 0 for x in rows) / 3600, 1),
                "grams": round(sum(x["grams"] or 0 for x in rows)), "cost": round(sum(x["cost"] or 0 for x in rows), 2),
                "success": round(100 * done / (done + bad)) if done + bad else None}

    by_printer, by_material = defaultdict(list), defaultdict(float)
    for x in prints:
        by_printer[x["printer"] or "A removed printer"].append(x)
        if x["grams"] and x["material"]:
            by_material[str(x["material"]).split(",")[0].strip()] += x["grams"]
    return {"total": add(prints), "printers": sorted(({"name": n, **add(r)} for n, r in by_printer.items()), key=lambda r: -r["prints"]),
            "materials": [{"name": n, "grams": round(g)} for n, g in sorted(by_material.items(), key=lambda x: -x[1])]}


# ---------------------------------------------------------------- several at once

def _each(ids: list[int], one) -> dict:
    """Do it for each; one that cannot be done does not hold up the rest."""
    done, failed = [], []
    for i in dict.fromkeys(ids):
        try:
            one(i)
            done.append(i)
        except HTTPException as e:
            failed.append({"id": i, "why": str(e.detail)[:300]})
    if not done:
        raise HTTPException(409, failed[0]["why"])
    return {"done": done, "failed": failed}


class ManyIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=300)


@router.post("/bulk/alerts/dismiss")
def alerts_dismiss(body: ManyIn, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    from .alerts import _dismiss
    return _each(body.ids, lambda i: _dismiss(i, db, p))


class AlarmsIn(ManyIn):
    action: str = Field(pattern="^(ack|dismiss)$")


@router.post("/bulk/alarms")
def alarms_many(body: AlarmsIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from .mobile_control import alarm_ack, alarm_dismiss
    one = alarm_ack if body.action == "ack" else alarm_dismiss
    return _each(body.ids, lambda i: one(i, db, p))


class UpkeepIn(ManyIn):
    action: str = Field(pattern="^(done|dismiss)$")
    notes: str | None = Field(default=None, max_length=2000)


@router.post("/bulk/maintenance")
def maintenance_many(body: UpkeepIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """done records the work and starts the plan's count again; dismiss only closes the task."""
    from . import farm as fr
    if body.action == "done":
        return _each(body.ids, lambda i: fr.maint_task_done(i, fr.DoneIn(notes=body.notes), db, p))
    return _each(body.ids, lambda i: fr.maint_task_dismiss(i, db, p))


# ---------------------------------------------------------------- the filament library

class LibraryFilament(BaseModel):
    vendor: str = Field(max_length=60)
    name: str = Field(max_length=80)
    type: str = Field(max_length=40)
    base: str | None = Field(default=None, max_length=120)
    support: bool = False
    to_bambu: bool = True
    source: dict | None = None
    settings: dict = {}                          # what differs from the slicer's own, "hf" inside for high-flow nozzles
    printers: dict[str, dict] = {}               # the same for one printer model alone


def _library(method: str, path: str = "", **kw):
    return _ask(_farm().request, method, f"/api/filaments{path}", retries=1, timeout=60, **kw)


@router.get("/filament-library")
def filament_library(_: Principal = Depends(need("view"))):
    """The filaments of the farm's Filament page with their print settings, and what can be set: {fields, groups, types,
    bases, printers, bambu, filaments}."""
    return _library("GET")


@router.get("/filament-library/defaults")
def filament_library_defaults(type: str, base: str = "", _: Principal = Depends(need("view"))):
    """What the slicer itself uses for a material on each printer model."""
    return _library("GET", "/defaults", params={"type": type, "base": base})


@router.post("/filament-library")
def add_library_filament(body: LibraryFilament, _: Principal = Depends(need("farm_control"))):
    return _library("POST", json=body.model_dump())


@router.post("/filament-library/send")
def send_library_filaments(_: Principal = Depends(need("farm_control"))):
    """Tries again to put them on the printers' screens."""
    return _library("POST", "/send")


@router.put("/filament-library/{filament_id}")
def change_library_filament(filament_id: int, body: LibraryFilament, _: Principal = Depends(need("farm_control"))):
    return _library("PUT", f"/{filament_id}", json=body.model_dump())


@router.delete("/filament-library/{filament_id}")
def remove_library_filament(filament_id: int, _: Principal = Depends(need("farm_control"))):
    return _library("DELETE", f"/{filament_id}")
