"""Mobile API v1, the print step (docs/mobile-api.md, The print step): everything about one print on one page, the same for a
sliced file of the library and for an earlier print, and the check of a product's slice that Print now waits for.

queue_job is the one way a sliced plate gets in the queue with choices of its own; the desktop app queues through it too.

Permissions: view to look, farm_queue to queue, slice to approve a slice or have it made again. A printer outside the
caller's list does not exist for them.
"""
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import Principal, need
from ..clients.base import ApiError
from ..db import get_db
from ..jobs import event
from ..models import Model, PrinterProfile, SliceResult
from ..services import filament_mapping, phone_slicing, printer_access, slicing
from ..services import phone_controls as pc
from . import mobile_library as ml
from .loose_files import _title

router = APIRouter(prefix="/api/mobile/v1", tags=["mobile"])
LAST = 6                   # prints of GET /prints/last


def _e(method: str, path: str, **kw):
    kw.setdefault("retries", 1)
    return ml._ask(ml._farm().e, method, path, **kw)


# ---------------------------------------------------------------- what prints

class Sliced:
    """A sliced file somebody wants printed: one of the library, or the farm's own copy of an earlier print."""

    def __init__(self, field: str, ident: int, path: str, name: str, made_for: str | None, nozzle=None):
        self.field, self.id, self.path, self.name, self.made_for = field, ident, path, name, made_for
        self.nozzle = float(nozzle) if isinstance(nozzle, (int, float)) else None

    @classmethod
    def file(cls, f: dict) -> "Sliced":
        if not ml._is_sliced(f):
            raise HTTPException(400, "Slice it first: only a sliced file can be printed")
        said = f.get("file_metadata") or f.get("metadata") or {}
        return cls("library_file_id", f["id"], f"/library/files/{f['id']}", f.get("filename") or "", f.get("sliced_for_model") or said.get("sliced_for_model"),
                   said.get("nozzle_diameter"))

    @classmethod
    def archive(cls, a: dict) -> "Sliced":
        return cls("archive_id", a["id"], f"/archives/{a['id']}", a.get("filename") or a.get("print_name") or "", a.get("sliced_for_model"), a.get("nozzle_diameter"))

    def needs(self, plate: int | None) -> list[dict]:
        return (_e("GET", f"{self.path}/filament-requirements", params={"plate_id": plate} if plate else None) or {}).get("filaments") or []

    def plates(self) -> list[dict]:
        if not self.name.lower().endswith(".3mf"):
            return []
        try:
            return (ml._farm().e("GET", f"{self.path}/plates", retries=1) or {}).get("plates") or []
        except ApiError:
            return []


# ---------------------------------------------------------------- into the queue

def queue_job(db: Session, p: Principal, what: Sliced, *, printer: dict | None, plate: int | None = None, copies: int = 1, hold: bool = False, now: bool = False,
              spools: list[dict] = (), settled: bool = True, project_id: int | None = None, hotends: dict | None = None, settings: dict | None = None, via: str) -> dict:
    """One sliced plate for a printer, or for the first free one of the model it was sliced for. The farm starts it when the
    printer is free and its plate is clear; hold leaves it waiting until someone releases it. With spools it prints from
    those, whatever their color."""
    if printer and phone_slicing.runs_on(what.made_for, printer) is False:
        raise HTTPException(409, f"This was sliced for {what.made_for}, not for {printer['name']}")
    if not printer:
        if printer_access.allowed(db, p) is not None:
            raise HTTPException(400, "Choose one of your printers")
        if not what.made_for:
            raise HTTPException(409, "The file does not say which printer it was sliced for: choose one")
    picked = {x["slot"] for x in spools}
    needs = [n for n in what.needs(plate) if n.get("used_in_plate") is not False or n.get("slot_id") in picked] if printer and (spools or now) else []
    if printer and now and not hold:
        # Asked to start now, on nozzles that don't fit it, a printer would take the plate and never start.
        why = filament_mapping.nozzle_problem(printer["name"], needs, _e("GET", f"/printers/{printer['id']}/nozzles") or {}, what.nozzle)
        if why:
            raise HTTPException(409, why)
    mapping = None
    if spools:
        if not printer:
            raise HTTPException(400, "Choose a printer to pick its spools")
        loaded = _e("GET", f"/printers/{printer['id']}/loaded") or {}
        try:
            mapping = filament_mapping.chosen(printer["name"], needs, _e("GET", f"/printers/{printer['id']}/status") or {}, loaded.get("slots") or [], list(spools),
                                              bool(loaded.get("tool_map")))
        except filament_mapping.MappingError as e:
            raise HTTPException(e.status, e.detail)
    job = {what.field: what.id, "quantity": copies, **({"plate_id": plate} if plate else {}),
           **({"project_id": project_id} if project_id else {}), **({"manual_start": True} if hold else {}),
           **({"insert_at_top": True} if now and not hold else {}), **({"ams_mapping": mapping} if mapping else {}),
           **({"filament_confirmed": False} if mapping and not settled else {}),
           **({"nozzle_rack_choice": hotends} if hotends and printer else {}), **(settings or {}),
           **({"printer_id": printer["id"]} if printer else {"target_model": what.made_for})}
    made = _e("POST", "/queue/", json=job) or {}
    event(db, "farm:queue", f"{what.name} queued for {printer['name'] if printer else 'any ' + str(what.made_for)}"
          + (f", {copies} copies" if copies > 1 else "") + (", held" if hold else "") + f" from {via}", actor=p.actor)
    db.commit()
    return made


# ---------------------------------------------------------------- the choices

def _gives(status: dict, waiting: int) -> str:
    """When a printer could start something, in words."""
    if not status.get("connected"):
        said = "Offline."
    elif pc.in_print(status):
        left = pc.whole(status.get("remaining_time"))
        said = ("Paused" if str(status.get("state") or "").upper().startswith("PAUS") else "Printing now") + (f", {_time(left)} left." if left else ".")
    elif status.get("awaiting_plate_clear"):
        said = "Its plate has to be cleared first."
    else:
        said = "Free now."
    return said + (f" {waiting} job{'s wait' if waiting != 1 else ' waits'} for it." if waiting else "")


def _time(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    return f"{h} h {m} m" if h and m else f"{h} h" if h else f"{m} m"


def _loaded(printer: dict, status: dict) -> tuple[list[dict], bool]:
    """The spools in a printer that a print can use, as the print step shows them, and whether a printer with several
    toolheads can print a filament on another one than it was sliced for."""
    said = _e("GET", f"/printers/{printer['id']}/loaded") or {}
    slots = said.get("slots") or []
    there = filament_mapping.spools(status)
    trays = {(int(u.get("id") or 0), int(t.get("id") or 0)): t for u in status.get("ams") or [] for t in u.get("tray") or []}
    out = []
    for s in slots:
        at, a = (s.get("ams_id"), s.get("tray_id")), s.get("assignment") or {}
        kind = (s.get("live") or {}).get("tray_type") or (there.get(at) or {}).get("type") or a.get("material")
        if not kind:
            continue
        t = trays.get(at) or s.get("live") or {}
        name = " ".join(str(x) for x in (a.get("brand"), a.get("material"), a.get("name")) if x) or t.get("tray_sub_brands") or kind
        left = a.get("remaining_g")
        toolhead = s.get("ams_type") == "Toolhead"
        out.append({"key": f"{at[0]}:{at[1]}", "label": s.get("label") if toolhead or at[0] == 255 else phone_slicing.slot_label(int(at[0]), int(at[1])),
                    "type": str(kind).upper(), "name": name, "color": phone_slicing.hex_color(a.get("color") or t.get("tray_color")),
                    "left_g": round(left) if isinstance(left, (int, float)) else None, "extruders": s.get("extruders") or [], "toolhead": at[1] if toolhead else None})
    return out, bool(said.get("tool_map"))


def _fits(need: dict, spool: dict, tool_map: bool) -> bool:
    """Whether a filament of the file can print from a loaded spool: the rules filament_mapping.chosen holds a job to."""
    if filament_mapping._group(need.get("type")) != filament_mapping._group(spool["type"]):
        return False
    if spool["toolhead"] is not None:
        return tool_map or spool["toolhead"] == int(need["slot_id"]) - 1
    return need.get("nozzle_id") is None or not spool["extruders"] or need["nozzle_id"] in spool["extruders"]


def _filaments(needs: list[dict], loaded: list[dict], tool_map: bool) -> list[dict]:
    """Each filament the file uses, the spools it can print from, and the best of them."""
    used, out = set(), []
    for n in needs:
        if not n.get("slot_id") or n.get("used_in_plate") is False:
            continue
        can = [s for s in loaded if _fits(n, s, tool_map)]
        best = phone_slicing.default_slots([{**n, "color": n.get("color")}], [s for s in can if s["key"] not in used] or can).get(n["slot_id"]) if can else None
        used.add(best)
        out.append({"slot": n["slot_id"], "type": n.get("type"), "color": phone_slicing.hex_color(n.get("color")), "grams": n.get("used_grams"),
                    "can": [s["key"] for s in can], "pick": best})
    return out


def _options(db: Session, p: Principal, what: Sliced, printer_id: int | None, any_: bool, last: dict | None = None, only=None) -> dict:
    """only: why a printer can't take this whatever it was sliced for, or None."""
    plates, needs = what.plates(), what.needs(None)
    try:
        waiting = [i for i in ml._farm().e("GET", "/queue/", retries=1) or [] if i.get("status") == "pending"]
    except ApiError:
        waiting = []
    printers, states = [], {}
    for x in ml._printers(db, p):
        why = f"This was sliced for the {what.made_for}" if phone_slicing.runs_on(what.made_for, x) is False else only(x) if only else None
        if not why:
            states[x["id"]] = ml._farm()._status(x["id"])
            try:
                why = filament_mapping.nozzle_problem("It", needs, ml._farm().e("GET", f"/printers/{x['id']}/nozzles", retries=1) or {}, what.nozzle)
            except ApiError:
                pass                              # the farm looks again before it starts anything
        printers.append({"id": x["id"], "name": x["name"], "fits": not why, "why": why,
                         "state": None if why else _gives(states[x["id"]], sum(1 for i in waiting if i.get("printer_id") == x["id"]))})
    fit = [x for x in printers if x["fits"]]
    everyone = printer_access.allowed(db, p) is None
    can_any = bool(everyone and what.made_for and len(fit) > 1)
    out = {"name": what.name, "title": _title(ml.SLICED.sub("", what.name)), "sliced_for": what.made_for, "printers": printers,
           "any": {"can": can_any, "model": what.made_for, "count": len(fit)}, "printer": None, "loaded": [], "last": last,
           "plates": [{"index": x.get("index"), "name": x.get("name"), "has_picture": bool(x.get("has_thumbnail")), "time_s": x.get("print_time_seconds"),
                       "grams": x.get("filament_used_grams"), "filaments": [{"slot": f.get("slot_id"), "grams": f.get("used_grams")} for f in x.get("filaments") or []]}
                      for x in plates],
           "may": {"queue": "farm_queue" in (p.get("perms") or [])}}
    if len(plates) > 1:                           # what the whole file uses: the engine answers for one plate when asked for none
        side = {n.get("slot_id"): n.get("nozzle_id") for n in needs if n.get("used_in_plate") is not False}
        rows: dict[int, dict] = {}
        for f in (f for x in plates for f in x.get("filaments") or [] if f.get("slot_id")):
            row = rows.setdefault(f["slot_id"], {**f, "nozzle_id": side.get(f["slot_id"]), "used_grams": 0})
            row["used_grams"] = round(row["used_grams"] + (f.get("used_grams") or 0), 1)
        needs = [rows[k] for k in sorted(rows)]
    chosen = None
    if not (any_ and can_any) and fit:
        ids = [x["id"] for x in fit]
        first = (last or {}).get("printer_id")
        chosen = printer_id if printer_id in ids else first if first in ids else next((x["id"] for x in fit if x["state"].startswith("Free now")), ids[0])
    loaded, tool_map = [], False
    if chosen is not None:
        printer = next(x for x in ml._printers(db, p) if x["id"] == chosen)
        loaded, tool_map = _loaded(printer, states[chosen])
    return {**out, "printer": chosen, "filaments": _filaments(needs, loaded, tool_map),
            "loaded": [{k: s[k] for k in ("key", "label", "type", "name", "color", "left_g")} for s in loaded]}


class SpoolPick(BaseModel):
    slot: int = Field(ge=1, le=64)
    key: str = Field(pattern=r"^\d{1,3}:\d{1,3}$")         # a loaded spool, as `loaded` names it


class PrintIn(BaseModel):
    printer_id: int | None = None                # none: the first free printer of the model it was sliced for
    plates: list[int] = Field(default=[], max_length=100)
    copies: int = Field(default=1, ge=1, le=50)
    now: bool = False                            # ahead of the jobs that wait
    hold: bool = False
    spools: list[SpoolPick] = Field(default=[], max_length=64)   # none: the farm matches them when the job's turn comes


def _print(db: Session, p: Principal, what: Sliced, body: PrintIn, only=None) -> dict:
    printer = ml._printer(db, p, body.printer_id) if body.printer_id is not None else None
    if only and (not printer or only(printer)):
        raise HTTPException(409, only(printer) if printer else "Choose a printer for it")
    there = {x.get("index"): x for x in what.plates()}
    plates: list[int | None] = list(dict.fromkeys(body.plates))
    if any(x not in there for x in plates):
        raise HTTPException(409, "That plate is not in the file any more")
    if not plates and len(there) > 1:
        raise HTTPException(400, "Choose at least one plate")
    if len(there) < 2:
        plates = [None]
    picks = [{"slot": s.slot, "ams_id": int(s.key.split(":")[0]), "tray_id": int(s.key.split(":")[1])} for s in body.spools]
    jobs, failed = [], []
    # Each one that goes to the top goes before the last: the other way round, the first plate prints first.
    for plate in (reversed(plates) if body.now and not body.hold else plates):
        try:
            made = queue_job(db, p, what, printer=printer, plate=plate, copies=body.copies, hold=body.hold, now=body.now, spools=picks, via="the phone app")
            jobs.append(made.get("id"))
        except HTTPException as e:
            failed.append({"plate": plate, "why": str(e.detail), "status": e.status_code})
    if not jobs:
        raise HTTPException(failed[0]["status"], failed[0]["why"])
    names = {}
    if picks and printer:
        names = {s["key"]: s for s in _loaded(printer, ml._farm()._status(printer["id"]))[0]}
    return {"queued": len(jobs), "jobs": jobs, "failed": [{k: f[k] for k in ("plate", "why")} for f in failed], "printer": printer["name"] if printer else None,
            "any": None if printer else f"any {what.made_for}", "copies": body.copies, "held": body.hold,
            "spools": [{"slot": s.slot, **{k: names[s.key][k] for k in ("label", "type", "name", "color")}} for s in body.spools if s.key in names]}


def _file(fid: int) -> Sliced:
    f = _e("GET", f"/library/files/{fid}") or {}
    return Sliced.file({**f, "id": fid})


@router.get("/library/files/{fid}/print-options")
def file_options(fid: int, printer_id: int | None = None, any: bool = False, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):  # noqa: A002
    """The print step for a sliced file: plates, printers (and why one doesn't fit), and what each filament can print from."""
    return _options(db, p, _file(fid), printer_id, any)


@router.post("/library/files/{fid}/print")
def file_print(fid: int, body: PrintIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Queue it as chosen, one job for each plate."""
    return _print(db, p, _file(fid), body)


# ---------------------------------------------------------------- an earlier print, again

def _same_file(a: dict) -> dict | None:
    """The library's file an earlier print was made from, while it is still the same one: looked for by its name, and for one
    that was renamed in the printer's newest jobs."""
    def read(fid):
        try:
            f = ml._farm().e("GET", f"/library/files/{fid}", retries=1) or {}
        except ApiError:
            return None
        return {**f, "id": fid} if ml._is_sliced(f) and f.get("file_hash") and f["file_hash"] == a.get("content_hash") else None

    named = [x["id"] for x in ml._files() if x.get("filename") == a.get("filename")][:3]
    hit = next((f for f in map(read, named) if f), None)
    if hit:
        return hit
    try:
        jobs = (ml._farm().e("GET", "/queue/history", params={"printer_id": a.get("printer_id"), "limit": 100}, retries=1) or {}).get("items") or []
    except ApiError:
        return None
    fid = next((j["library_file_id"] for j in jobs if j.get("archive_id") == a["id"] and j.get("library_file_id")), None)
    return read(fid) if fid and fid not in named else None


def _earlier(db: Session, p: Principal, aid: int):
    """An earlier print as something to print: (what, its choices then, why a printer can't take it). A Bambu Lab printer prints
    from the farm's own copy of the print; any other one only from the library, while the file is there and still the same."""
    from .mobile_farm import _archive
    a = _archive(db, p, aid)
    own = next((x for x in ml._ask(ml._farm()._printers_raw) if x.get("id") == a.get("printer_id")), {})
    if own.get("connection_type") == "bambu":
        what = Sliced.archive(a)

        def only(x):
            return None if x.get("family") == "bambu" else "It can print this only from a file in the library"
    else:
        f = _same_file(a)
        what, gone = (Sliced.file(f), None) if f else (Sliced.archive(a), "Its file is not in the library any more, or it was changed")

        def only(_):
            return gone
    plate = a.get("plate_id")
    # A job of several copies is one row for each in the queue, so the number is the print's own.
    return what, {"printer_id": a.get("printer_id"), "plates": [plate] if plate else [], "copies": 1}, only


@router.get("/prints/last")
def last_prints(printer: str | None = None, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The newest finished prints that can be printed again, each model once, for Home and a printer's page."""
    from . import mobile_farm as mf
    params = {}
    if printer:
        printer_access.require(db, p, printer)
        params["printer_id"] = int(ml._ask(ml._farm()._by_name, printer)["id"])
    rows = mf._seen(db, p, (_e("GET", "/print-log/", params={**params, "limit": 60, "offset": 0}) or {}).get("items") or [])
    out, seen, names = [], set(), mf._names()
    for x in sorted(rows, key=lambda r: str(r.get("completed_at") or r.get("created_at") or ""), reverse=True):
        if not x.get("archive_id") or x["archive_id"] in seen or (x.get("printer_id"), x.get("print_name")) in seen:
            continue
        seen |= {x["archive_id"], (x.get("printer_id"), x.get("print_name"))}
        out.append(mf._entry(x, names))
        if len(out) == LAST:
            break
    return {"prints": out}


@router.get("/prints/{aid}/print-options")
def print_options(aid: int, printer_id: int | None = None, any: bool = False, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):  # noqa: A002
    """The print step for an earlier print, filled in with its printer and plate, and with the filament loaded now."""
    what, last, only = _earlier(db, p, aid)
    return _options(db, p, what, printer_id, any, last, only)


@router.post("/prints/{aid}/print")
def print_again(aid: int, body: PrintIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """A new job from an earlier print. The earlier one keeps its place in the history."""
    what, _, only = _earlier(db, p, aid)
    return _print(db, p, what, body, only)


# ---------------------------------------------------------------- a product's slice, before Print now

def _slice(db: Session, p: Principal, rid: int) -> tuple[SliceResult, Model, PrinterProfile]:
    r = db.get(SliceResult, rid)                  # another team's is a 404
    prof = db.get(PrinterProfile, r.profile_id) if r else None
    m = db.get(Model, r.model_id) if r else None
    if not prof or not m:
        raise HTTPException(404, "That slice is gone")
    from ..services.plates import farm_printer_name
    printer_access.require(db, p, farm_printer_name(prof))
    return r, m, prof


def waits(r: SliceResult | None) -> bool:
    """A slice that somebody has to look at before its printer uses it."""
    return bool(r and r.file_ids and (r.state == "review" or (r.state == "stale" and r.file_ids != (r.approved_file_ids or []))))


def to_check(db: Session, m: Model) -> list[dict]:
    """The slices of a product that wait for a yes, for GET /products/{id}/print-options."""
    out = []
    for r, prof in db.execute(select(SliceResult, PrinterProfile).join(PrinterProfile, PrinterProfile.id == SliceResult.profile_id)
                              .where(SliceResult.model_id == m.id, PrinterProfile.active.is_(True)).order_by(PrinterProfile.is_default.desc(), PrinterProfile.name)):
        if waits(r):
            st = r.stats or {}
            out.append({"id": r.id, "profile_id": prof.id, "printer": prof.name, "time_s": st.get("time_s"), "grams": st.get("grams"),
                        "warnings": len(st.get("warnings") or []) + len(r.problems or [])})
    return out


@router.get("/slices/{rid}")
def slice_look(rid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """A product's slice: its plates, time, filament and warnings."""
    r, m, prof = _slice(db, p, rid)
    st = r.stats or {}
    return {"id": r.id, "state": "review" if waits(r) else r.state, "title": m.product.title if m.product and m.product.title else m.name, "printer": prof.name,
            "pictures": len(r.previews or []), "time_s": st.get("time_s"), "grams": st.get("grams"), "copies": st.get("copies") or 1, "tower_g": st.get("tower_g"),
            "filaments": [{"type": t.get("material"), "color": phone_slicing.hex_color(t.get("color_hex")), "color_name": t.get("color_name"), "grams": t.get("grams"),
                           "preset": t.get("preset")} for t in st.get("tools") or []],
            "warnings": [_sentence(w) for w in [*(st.get("warnings") or []), *(x.get("msg") for x in r.problems or [])] if w],
            "process": st.get("process"), "slicer": f"{slicing.label(r.engine or 'orca')} {str(r.engine_version or '').lstrip('v')}".strip(),
            "sliced_at": r.sliced_at.isoformat() if r.sliced_at else None, "may": {"approve": "slice" in (p.get("perms") or [])}}


def _sentence(text) -> str:
    s = str(text).strip()
    return s[:1].upper() + s[1:] + ("" if s.endswith((".", "!", "?")) else ".")


@router.get("/slices/{rid}/picture/{n}")
def slice_picture(rid: int, n: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    r, _, _ = _slice(db, p, rid)
    names = sorted((x for x in r.previews or [] if re.fullmatch(r"preview_plate_\d+\.png", x)), key=lambda x: int(re.sub(r"\D", "", x)))
    path = slicing.preview_dir(r.id) / names[n - 1] if 0 < n <= len(names) else None
    if not path or not path.exists():
        raise HTTPException(404, "There is no picture of that plate")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@router.post("/slices/{rid}/approve")
def slice_approve(rid: int, db: Session = Depends(get_db), p: Principal = Depends(need("slice"))):
    """The printer uses this slice from now on, as with Approve in the hub."""
    from . import slicing as pages
    r, _, prof = _slice(db, p, rid)
    if not waits(r):
        raise HTTPException(409, "This slice does not wait for a check any more")
    pages.approve(rid, db, p)
    return {"ok": True, "profile_id": prof.id, "printer": prof.name}


@router.post("/slices/{rid}/again")
def slice_again(rid: int, db: Session = Depends(get_db), p: Principal = Depends(need("slice"))):
    """Slice it once more with the same settings. The approved one stays in use until the new one is approved."""
    from . import slicing as pages
    r, m, prof = _slice(db, p, rid)
    opts = {k: v for k, v in ((r.spec or {}).get("_opts") or (r.stats or {}).get("opts") or {}).items() if k != "approve"}
    j = pages._queue(db, m.id, prof.id, opts, p.actor)
    db.commit()
    return {"ok": True, "job_id": j.id, "printer": prof.name}
