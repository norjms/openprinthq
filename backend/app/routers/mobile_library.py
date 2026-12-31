"""Mobile API v1, the library and slicing (docs/mobile-api.md, Library and slicing): the farm's files beside the
models on the phone, putting an STL or 3MF there, slicing it for one of the farm's printers, and queueing the result.

The files are the ones Loose files shows in the hub (routers/loose_files.py) and the engine does the slicing, as for the
farm's own Slice dialog. Nothing is queued by slicing: that is a call of its own.

Permissions: view to look, farm_queue to add a file or queue one, slice to slice. A printer outside the caller's list
does not exist for them.
"""
import json
import logging
import re
import shutil
import tempfile
import time
from pathlib import Path
from urllib.parse import quote, urlsplit

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from ..auth import Principal, need
from ..clients import farm as farm_client
from ..clients.base import ApiError
from ..config import settings
from ..db import get_db
from ..jobs import enqueue, event
from ..services import library_site, phone_slicing, printer_access
from ..services.connections import NotConnected
from .loose_files import MAX_UPLOAD, _known, _title

router = APIRouter(prefix="/api/mobile/v1/library", tags=["mobile"])
log = logging.getLogger("hub.mobile_library")
UPLOAD_EXT = (".3mf", ".stl")
SLICED = re.compile(r"\.(gcode\.3mf|gcode|gco|g|bgcode)$", re.I)
LISTING_AGE = 120.0        # seconds: thousands of presets, asked for again with every printer or plate picked
_listing: dict = {"at": 0.0, "for": None, "presets": None}


def _said(e: ApiError) -> str:
    """The farm's own words in an error, out of the JSON it answers with."""
    try:
        d = json.loads(e.message)
        d = d.get("detail") or d.get("error") or d
        if isinstance(d, dict):
            why = [x.get("error") for x in d.get("errors") or [] if isinstance(x, dict) and x.get("error")]
            d = "; ".join(why) or d.get("message") or json.dumps(d)
        return str(d)[:400]
    except (ValueError, AttributeError, TypeError):
        return str(e.message)[:400]


def _farm():
    try:
        f = farm_client()
    except NotConnected as e:
        raise HTTPException(409, str(e) or "the farm is not connected")
    if f.kind != "openprinthq":
        raise HTTPException(400, "this needs the farm as the team's farm")
    return f


def _ask(call, *a, **k):
    """One call to the farm, with its refusals passed on and its failures as 502."""
    try:
        return call(*a, **k)
    except NotConnected as e:
        raise HTTPException(409, str(e) or "the farm is not connected")
    except ApiError as e:
        raise HTTPException(e.status if e.status in (400, 404, 409, 413, 422) else 502, _said(e))


def _is_sliced(f: dict) -> bool:
    """Holds G-code: by its name, or a 3MF exported with its plates sliced, which says how long they print."""
    return bool(SLICED.search(f.get("filename") or "")) or bool(f.get("print_time_seconds"))


def _utc(at: str | None) -> str | None:
    """The engine's times are UTC but do not say so; a phone would take one for its own time."""
    return f"{at}Z" if at and "T" in at and not re.search(r"(Z|[+-]\d\d:?\d\d)$", at) else at


def _shape(f: dict, known: dict | None = None, origins: dict | None = None) -> dict:
    name = f.get("filename") or ""
    came = library_site.shape((origins or {}).get(f.get("id")), f)
    sliced = _is_sliced(f)
    ext = "gcode" if SLICED.search(name) else name.lower().rpartition(".")[2]
    return {"id": f.get("id"), "filename": name, "title": _title(SLICED.sub("", name)), "kind": ext, "sliced": sliced,
            "can_slice": ext in ("stl", "3mf"), "size": f.get("file_size"), "created_at": _utc(f.get("created_at")),
            "has_picture": bool(f.get("thumbnail_path") or (came and came["pictures"])), "from": came, "sliced_for": f.get("sliced_for_model") if sliced else None,
            "time_s": f.get("print_time_seconds"), "grams": f.get("filament_used_grams"),
            "in_model": (known or {}).get(str(f.get("id"))), "link": f.get("external_url") or None, "collections": [t.get("id") for t in f.get("tags") or []]}


def _may(p: Principal) -> dict:
    perms = p.get("perms") or []
    return {"upload": "farm_queue" in perms, "slice": "slice" in perms, "queue": "farm_queue" in perms,
            "remove": "farm_control" in perms}


def _files() -> list[dict]:
    return _ask(_farm().e, "GET", "/library/files?include_root=false", retries=1) or []


def _file(fid: int) -> dict:
    f = next((x for x in _files() if x.get("id") == fid), None)
    if not f:
        raise HTTPException(404, "That file is not in the library any more")
    return f


def _printers(db: Session, p: Principal) -> list[dict]:
    raw = _ask(_farm()._printers_raw)
    return printer_access.visible(db, p, [
        {"id": x.get("id"), "name": x.get("name"), "model": x.get("model"), "family": x.get("connection_type"),
         "installed_plate": x.get("installed_plate")}
        for x in raw if x.get("is_active", True)])


def _printer(db: Session, p: Principal, pid: int) -> dict:
    x = next((x for x in _printers(db, p) if x["id"] == pid), None)
    if not x:
        raise HTTPException(404, "printer not found")
    return x


@router.get("/files")
def files(all: bool = False, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The library's files, newest first, without the ones that belong to a model unless all=true."""
    known = _known(db)
    origins = library_site.origins(db)
    rows = [_shape(f, known, origins) for f in _files()]
    rows.sort(key=lambda r: (r["created_at"] or "", r["id"] or 0), reverse=True)
    from .mobile_farm import collections
    return {"files": [r for r in rows if all or not r["in_model"]], "collections": collections(), "may": _may(p)}


def _page(url: str) -> str | None:
    """The model's page a phone sent with its file: a plain web address, or nothing. It is kept as a link for people
    to open; the hub never opens it."""
    url = (url or "").strip()
    try:
        u = urlsplit(url)
        ok = u.scheme in ("http", "https") and u.hostname and "@" not in u.netloc
    except ValueError:
        ok = False
    return url if ok and len(url) <= 500 and not re.search(r"[\s<>\"]", url) else None


def _keep_page(farm, r: dict, page: str) -> None:
    """The page stays with the file. One the library had already keeps the page it has. The file is in either way."""
    try:
        if r["reused"] and next((f.get("external_url") for f in _files() if f.get("id") == r["id"]), None):
            return
        farm.e("PUT", f"/library/files/{int(r['id'])}", json={"external_url": page}, retries=1)
    except (ApiError, NotConnected, HTTPException) as e:
        log.warning("the page of library file %s was not kept: %s", r.get("id"), e)


def _keep_origin(db: Session, fid: int, page: str | None, said: dict) -> None:
    """Whose model it is, as far as the file and its page's address say. The file is in either way."""
    try:
        f = next((x for x in _files() if x.get("id") == fid), None)
        site = library_site.same_model(page)
        if f:
            library_site.keep(db, f, platform=site[0] if site else None, url=page, title=said.get("title"),
                              designer=said.get("designer"), license_raw=said.get("license"))
    except (ApiError, NotConnected, HTTPException) as e:
        log.warning("where library file %s came from was not kept: %s", fid, e)


@router.get("/known")
def known_page(url: str, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """What the hub has already of the model at this address: its files in the library, and the model made of it. Only the
    address is compared; the hub doesn't open it."""
    from .. import sources
    page = _page(url)
    if not page:
        raise HTTPException(400, "That is not a link to a model's page")
    site = library_site.same_model(page)
    origins = library_site.origins(db)
    m = sources.base.find_existing(db, site[0], site[1], page) if site else None
    return {"files": [_shape(f, None, origins) for f in library_site.in_library(_files(), page)],
            "model": {"id": m.id, "code": m.code, "name": m.name} if m else None,
            "can_fetch": bool(site) and sources.reads_files(db, site[0])}


class FromSiteIn(BaseModel):
    url: str


@router.post("/from-site")
def from_site(body: FromSiteIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Download a model's STL and 3MF files into the library, with its page, designer, license and pictures. It makes no
    draft product. Follow GET /jobs/{job_id}: its result has files, each {id, filename, reused}."""
    from .. import sources
    page = _page(body.url)
    site = library_site.same_model(page) if page else None
    if not site:
        raise HTTPException(400, "That is not a link to a model's page")
    platform, ext = site
    if not sources.reads_files(db, platform):
        label = sources.PLATFORM_LABEL[platform]
        why = (f"{label} only gives its files to a person. Download the model there and add the file"
               if platform in sources.BROWSER_FILES else f"{label} needs an account first: hub Settings, Accounts and model sites")
        raise HTTPException(409, why)
    _farm()
    j = enqueue(db, "library.from_site", ref=f"{platform}:{ext}", payload={"platform": platform, "id": ext, "url": page},
                actor=p.actor, max_attempts=3)
    db.commit()
    return {"job_id": j.id, "platform": platform}


@router.post("/files")
def upload(file: UploadFile = File(...), source_url: str = Form(""), db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Put an STL or 3MF in the library. A file it already has is answered with reused: true, and not kept twice.
    source_url: the model's page on the site the person downloaded it from, kept with the file as its link."""
    name = Path((file.filename or "").replace("\\", "/")).name
    if not name.lower().endswith(UPLOAD_EXT):
        raise HTTPException(400, "Use a 3MF or STL file")
    farm = _farm()
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        dst = Path(td) / "file"
        with open(dst, "wb") as out:
            shutil.copyfileobj(file.file, out)
        size = dst.stat().st_size
        if not size:
            raise HTTPException(400, "That file is empty")
        if size > MAX_UPLOAD:
            raise HTTPException(413, "That file is over 800 MB")
        said = library_site.from_3mf(dst) if name.lower().endswith(".3mf") else {}
        r = _ask(farm.add_library_file, str(dst), name)
    page = _page(source_url)
    if page and r["id"]:
        _keep_page(farm, r, page)
    if r["id"] and (page or said):
        _keep_origin(db, r["id"], page, said)
    if not r["reused"]:
        event(db, "farm:library", f"{r['filename']} added to the library from a phone", actor=p.actor)
        db.commit()
    return r


@router.get("/files/{fid}")
def one(fid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """One file, its plates, and for G-code the filament it uses and the printers it can be queued for."""
    f = _file(fid)
    out = {**_shape(f, _known(db), library_site.origins(db)), "plates": [], "filaments": [], "queue_printers": [], "may": _may(p)}
    if out["kind"] == "3mf":
        d = _ask(_farm().e, "GET", f"/library/files/{fid}/plates", retries=1) or {}
        out["plates"] = _plates(d)
    if out["sliced"]:
        out["filaments"] = [{"slot_id": x.get("slot_id"), "type": x.get("type"), "color": phone_slicing.hex_color(x.get("color")),
                             "grams": x.get("used_grams")} for x in _filaments(fid) if x.get("used_in_plate") is not False]
        out["queue_printers"] = [{"id": x["id"], "name": x["name"]} for x in _printers(db, p)
                                 if phone_slicing.runs_on(out["sliced_for"], x) is not False]
    return out


def _filaments(fid: int, **params) -> list[dict]:
    """The filaments a file asks for; none for an STL, or a 3MF that says nothing about them."""
    try:
        return (_farm().e("GET", f"/library/files/{fid}/filament-requirements", params=params or None, retries=1) or {}).get("filaments") or []
    except ApiError:
        return []


def _plates(d: dict) -> list[dict]:
    return [{"index": x.get("index"), "name": x.get("name"), "has_picture": bool(x.get("has_thumbnail"))} for x in d.get("plates") or []]


@router.get("/files/{fid}/picture")
def picture(fid: int, plate: int | None = None, n: int | None = None, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """Its own picture, or one plate's. n: the model page's picture of that number, which also stands in for a file that
    has none of its own."""
    from ..clients.openprinthq_api import API

    def of_page(i: int) -> Response | None:
        row = library_site.origins(db).get(fid)
        p = library_site.picture(row, i) if row else None
        return Response(p.read_bytes(), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=300"}) if p else None
    if n is not None:
        found = of_page(n)
        if not found:
            raise HTTPException(404, "no picture")
        return found
    path = f"plate-thumbnail/{plate}" if plate else "thumbnail"
    try:
        r = _ask(_farm().request, "GET", f"{API}/library/files/{fid}/{path}", retries=1, expect_json=False)
    except HTTPException as e:
        found = of_page(1) if e.status_code == 404 and not plate else None
        if not found:
            raise
        return found
    kind = r.headers.get("content-type") or ""
    if not kind.startswith("image/") or "svg" in kind:
        raise HTTPException(404, "no picture")
    return Response(r.content, media_type=kind, headers={"Cache-Control": "private, max-age=300"})


# ---------------------------------------------------------------- slicing

@router.get("/files/{fid}/download")
def download(fid: int, _: Principal = Depends(need("view"))):
    """The file itself, under its own name, passed on as the farm sends it."""
    import httpx
    from ..clients.openprinthq_api import API
    name = Path((_file(fid).get("filename") or f"file-{fid}").replace("\\", "/")).name
    farm = _farm().client
    try:
        r = farm.send(farm.build_request("GET", f"{API}/library/files/{fid}/download"), stream=True)
    except httpx.HTTPError:
        raise HTTPException(502, "The farm did not send the file")
    if r.status_code >= 400:
        r.close()
        raise HTTPException(404 if r.status_code == 404 else 502, "The farm did not send the file")
    head = {"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}", "Cache-Control": "private, no-store"}
    if r.headers.get("content-length") and not r.headers.get("content-encoding"):
        head["Content-Length"] = r.headers["content-length"]         # so the phone can say how far it is
    return StreamingResponse(r.iter_bytes(1 << 20), media_type="application/octet-stream", headers=head, background=BackgroundTask(r.close))


def _presets(farm, team: int) -> dict:
    now = time.monotonic()
    if _listing["presets"] is None or _listing["for"] != team or now - _listing["at"] > LISTING_AGE:
        _listing.update(presets=_ask(farm.e, "GET", "/slicer/presets", retries=1) or {}, at=now)
        _listing["for"] = team
    return _listing["presets"]


def _choices(p: Principal, f: dict, printer: dict, plate: int | None, pick: dict | None = None):
    farm, fid = _farm(), f["id"]
    d = _ask(farm.e, "GET", f"/library/files/{fid}/plates", retries=1) or {} if _shape(f)["kind"] == "3mf" else {}
    plates = _plates(d)
    if plate and plates and plate not in [x["index"] for x in plates]:
        raise HTTPException(400, f"That file has no plate {plate}")
    plate = (plate or plates[0]["index"]) if len(plates) > 1 else None
    fil = _filaments(fid, full_slots="true", **({"plate_id": plate} if plate else {}))
    loaded = _ask(farm.e, "GET", "/slicer/loaded-spools", retries=1) or {}
    entry = next((x for x in loaded.get("printers") or [] if x.get("id") == printer["id"]), None)
    st = farm._status(printer["id"])
    nozzle = ((st.get("nozzles") or [{}])[0] or {}).get("nozzle_diameter") or st.get("nozzle_diameter")
    try:
        c = phone_slicing.Choices(printer, nozzle, _presets(farm, p.team_id), entry, fil, d.get("embedded_process"), pick)
    except ValueError as e:
        raise HTTPException(409, str(e))
    return c, plates, plate, nozzle


@router.get("/files/{fid}/slice-options")
def slice_options(fid: int, printer_id: int | None = None, plate: int | None = None, db: Session = Depends(get_db),
                  p: Principal = Depends(need("slice"))):
    """What to choose from for one printer and plate, with the best starting choice for each. Without printer_id, the
    first printer OrcaSlicer has a profile for."""
    f = _file(fid)
    if not _shape(f)["can_slice"]:
        raise HTTPException(400, "Only an STL or 3MF model can be sliced")
    printers = _printers(db, p)
    out = {"file": _shape(f, None, library_site.origins(db)), "printers": [{"id": x["id"], "name": x["name"], "can_slice": bool(phone_slicing.orca_printer(x))} for x in printers],
           "may": _may(p)}
    if printer_id is None:
        printer_id = next((x["id"] for x in out["printers"] if x["can_slice"]), None)
        if printer_id is None:
            return {**out, "printer": None, "plates": [], "plate": None, "problem": "No printers to slice for yet"}
    printer = _printer(db, p, printer_id)
    c, plates, plate, nozzle = _choices(p, f, printer, plate)
    return {**out, "printer": {"id": printer["id"], "name": printer["name"], "nozzle": nozzle}, "plates": plates, "plate": plate, **c.answer()}


class FilamentPick(BaseModel):
    slot_id: int
    slot: str | None = Field(default=None, max_length=40)
    preset: str | None = Field(default=None, max_length=300)


class SliceIn(BaseModel):
    printer_id: int
    plate: int | None = None
    profile: str | None = Field(default=None, max_length=300)
    process: str | None = Field(default=None, max_length=300)
    filaments: list[FilamentPick] = Field(default_factory=list, max_length=64)


@router.post("/files/{fid}/slice")
def slice_file(fid: int, body: SliceIn, db: Session = Depends(get_db), p: Principal = Depends(need("slice"))):
    """Start slicing. The result lands in the library beside the model; nothing is queued."""
    f = _file(fid)
    if not _shape(f)["can_slice"]:
        raise HTTPException(400, "Only an STL or 3MF model can be sliced")
    printer = _printer(db, p, body.printer_id)
    c, _, plate, _ = _choices(p, f, printer, body.plate, body.model_dump())
    try:
        req = c.request(plate)
    except ValueError as e:
        raise HTTPException(409, str(e))
    r = _ask(_farm().e, "POST", f"/library/files/{fid}/slice", json=req, retries=1) or {}
    event(db, "farm:library", f"{f.get('filename')} is being sliced for {printer['name']} from a phone", actor=p.actor)
    db.commit()
    return {"job_id": r.get("job_id"), "status": r.get("status"), "printer": {"id": printer["id"], "name": printer["name"]}}


@router.get("/slice-jobs/{job_id}")
def slice_job(job_id: int, _: Principal = Depends(need("slice"))):
    """How a slice stands: status queued, running, completed or failed, progress in percent, and the sliced file."""
    j = _ask(_farm().e, "GET", f"/slice-jobs/{job_id}", retries=1) or {}
    now = j.get("progress") or {}          # {"stage", "total_percent", ...}, from a slicing service that reports it
    pct = now.get("total_percent")
    r = j.get("result") or {}
    done = j.get("status") == "completed"
    return {"job_id": job_id, "status": j.get("status"), "stage": now.get("stage"),
            "progress": max(0, min(100, round(pct))) if isinstance(pct, (int, float)) else None,
            "error": (j.get("error_detail") or "The slicer could not slice this") if j.get("status") == "failed" else None,
            "file": {"id": r.get("library_file_id"), "title": _title(SLICED.sub("", r.get("name") or "")),
                     "time_s": r.get("print_time_seconds"), "grams": r.get("filament_used_g")} if done else None}


class QueueIn(BaseModel):
    printer_id: int


@router.post("/files/{fid}/queue")
def queue_file(fid: int, body: QueueIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Add a sliced file to one printer's queue. The farm starts it when that printer is free and its plate is clear."""
    f = _file(fid)
    if not _is_sliced(f):
        raise HTTPException(400, "Slice it first: only a sliced file can be printed")
    printer = _printer(db, p, body.printer_id)
    if phone_slicing.runs_on(f.get("sliced_for_model"), printer) is False:
        raise HTTPException(409, f"This was sliced for {f['sliced_for_model']}, not for {printer['name']}")
    r = _ask(_farm().e, "POST", "/library/files/add-to-queue", json={"file_ids": [fid], "printer_id": printer["id"]}, retries=1) or {}
    if not r.get("added"):
        why = "; ".join(str(x.get("error")) for x in r.get("errors") or []) or "the farm did not take it"
        raise HTTPException(409, why)
    event(db, "farm:queue", f"{f.get('filename')} queued for {printer['name']} from a phone", actor=p.actor)
    db.commit()
    return {"queued": True, "queue_item_id": r["added"][0].get("queue_item_id"), "printer": {"id": printer["id"], "name": printer["name"]}}
