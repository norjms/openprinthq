"""Mobile API: the farm's own printers, for a big screen (docs/mobile-api.md, Setting up printers). Finding and adding a
printer, what is kept about each one, and groups.

The permissions are the farm page's own: only an owner adds a printer or looks for printers on the network, and whoever
controls the printers changes what is kept about them and their groups. An access code or key goes to the farm and never
comes back: an answer only says whether there is one.
"""
import ipaddress
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import Principal, need
from ..db import get_db
from ..services import printer_access
from .mobile_farm import _did, _e

router = APIRouter(prefix="/api/mobile/v1", tags=["mobile"])

ADDRESS = r"^[A-Za-z0-9]([A-Za-z0-9.\-]{0,251}[A-Za-z0-9])?$"
# What the farm connects to, and what each one asks for. The farm's page has the same list (farm/web, Add a printer).
KINDS = [
    {"key": "bambu", "label": "Bambu Lab", "about": "X1, P1, A1, H2D", "serial": True, "code": "access_code", "code_needed": True, "port": None,
     "note": "The address, the serial number and the access code are on the printer's screen, under its network settings."},
    {"key": "klipper", "label": "Klipper", "about": "Voron, RatRig, Creality, Snapmaker U1", "serial": False, "code": "api_key", "code_needed": False, "port": 7125,
     "note": "Any Klipper printer with Moonraker (Mainsail or Fluidd). A key is only needed when its Moonraker asks for one."},
    {"key": "prusalink", "label": "Prusa", "about": "MK4, XL, CORE One", "serial": False, "code": "api_key", "code_needed": True, "port": 80,
     "note": "The address and the PrusaLink password are on the printer's screen: Settings, Network, PrusaLink."},
    {"key": "octoprint", "label": "OctoPrint", "about": "Any printer with OctoPrint", "serial": False, "code": "api_key", "code_needed": True, "port": 80,
     "note": "The key is made in OctoPrint: Settings, Application Keys."},
    {"key": "duet", "label": "Duet", "about": "RepRapFirmware", "serial": False, "code": None, "code_needed": False, "port": 80, "note": None},
    {"key": "flashforge", "label": "FlashForge", "about": "On your own network", "serial": False, "code": None, "code_needed": False, "port": 8899, "note": None},
    {"key": "mks", "label": "MKS", "about": "MKS Wi-Fi module", "serial": False, "code": None, "code_needed": False, "port": 8080, "note": None},
    {"key": "snapmaker", "label": "Snapmaker", "about": "Artisan, J1, 2.0", "serial": False, "code": "api_key", "code_needed": False, "port": 8080,
     "note": "The first time, tap Allow on the printer's screen."},
]
KIND = {k["key"]: k for k in KINDS}
# Tried on real printers: Bambu Lab, a Prusa MK4S and a Snapmaker U1 (Klipper). The rest is marked where a printer is added,
# as on the farm's page (farm/web/src/lib/addPrinter.js). The label is changed only in that list, for apps that know nothing of it.
TRIED = {"bambu", "prusalink", "klipper"}
NOT_TESTED = "Not tested yet: nobody has run OpenPrintHQ with a real one so far. Stay beside the printer for the first print."
KLIPPER = "Only the Snapmaker U1 has been tried, other Klipper printers are not tested yet."
SCANS = {"bambu": "", "klipper": "/klipper", "others": "/others"}


def owner(p: Principal = Depends(need("farm_control"))) -> Principal:
    if p.get("role") != "owner" and not p.get("platform_admin"):
        raise HTTPException(403, "only an owner can add printers")
    return p


# ---------------------------------------------------------------- finding and adding

def marked(k: dict) -> dict:
    if k["key"] in TRIED:
        return {**k, "tested": True, "note": f"{k['note']} {KLIPPER}" if k["key"] == "klipper" else k["note"]}
    return {**k, "tested": False, "label": f"{k['label']} (not tested yet)", "note": " ".join(x for x in (k["note"], NOT_TESTED) if x)}


@router.get("/printer-kinds")
def kinds(_: Principal = Depends(owner)):
    """What can be added, and the network to look on: that of the first printer that has an address."""
    network = None
    for x in _e("GET", "/printers/") or []:
        try:
            network = str(ipaddress.ip_network(f"{x.get('ip_address')}/24", strict=False))
            break
        except ValueError:
            continue
    return {"kinds": [marked(k) for k in KINDS], "network": network or "192.168.1.0/24"}


class FindIn(BaseModel):
    network: str = Field(max_length=43)


@router.post("/printer-finder")
def find(body: FindIn, _: Principal = Depends(owner)):
    """Looks for printers of every kind on a network of your own. Ask GET /printer-finder until running is false."""
    try:
        net = ipaddress.ip_network(body.network.strip(), strict=False)
    except ValueError:
        raise HTTPException(422, "Give a network such as 192.168.1.0/24")
    if net.version != 4 or not net.is_private or net.is_loopback or net.is_link_local or net.prefixlen < 22:
        raise HTTPException(422, "Give a network of your own with at most 1,024 addresses, such as 192.168.1.0/24")
    failed = []
    for name, at in SCANS.items():
        try:
            _e("POST", f"/discovery{at}/scan", json={"subnet": str(net), "timeout": 1.5})
        except HTTPException as e:
            failed.append((name, e))
    if len(failed) == len(SCANS):
        raise failed[0][1]
    return {"ok": True, "network": str(net)}


@router.get("/printer-finder")
def found(_: Principal = Depends(owner)):
    """How far the look is, and the printers found that aren't in the farm yet. A Klipper printer that also answers as
    OctoPrint is listed once."""
    mine = _e("GET", "/printers/") or []
    serials = {str(x.get("serial_number") or "").upper() for x in mine} - {""}
    at_address = {(str(x.get("ip_address") or ""), x.get("connection_type")) for x in mine}
    running, scanned, total, out, seen = False, 0, 0, [], set()
    for name, at in SCANS.items():
        try:
            s = _e("GET", f"/discovery{at}/scan/status") or {}
            rows = _e("GET", f"/discovery{at}/printers") or []
        except HTTPException:
            continue            # an engine without this scan
        running = running or bool(s.get("running"))
        scanned, total = scanned + int(s.get("scanned") or 0), total + int(s.get("total") or 0)
        for x in rows:
            ip, kind = str(x.get("ip_address") or ""), x.get("connection_type") or name
            serial = str(x.get("serial") or "").upper()
            if not ip or ip in seen or kind not in KIND or serial in serials or (ip, kind) in at_address:
                continue
            seen.add(ip)
            out.append({"kind": kind, "label": KIND[kind]["label"], "name": x.get("name"), "address": ip, "model": x.get("model"),
                        "serial": x.get("serial") if kind == "bambu" else None, "port": x.get("port")})
    return {"running": running, "scanned": scanned, "total": total, "found": out}


class NewPrinter(BaseModel):
    kind: Literal["bambu", "klipper", "prusalink", "octoprint", "duet", "flashforge", "mks", "snapmaker"]
    name: str = Field(min_length=1, max_length=100)
    address: str = Field(max_length=253, pattern=ADDRESS)
    port: int | None = Field(default=None, ge=1, le=65535)
    serial: str | None = Field(default=None, max_length=50)
    code: str | None = Field(default=None, max_length=255)
    model: str | None = Field(default=None, max_length=100)
    location: str | None = Field(default=None, max_length=100)
    anyway: bool = False        # add it although it doesn't answer now


@router.post("/printers")
def add(body: NewPrinter, db: Session = Depends(get_db), p: Principal = Depends(owner)):
    """Checks that the printer answers, then adds it. One that doesn't answer is 409 with what does answer at that
    address, until it is sent again with anyway."""
    k, name, code = KIND[body.kind], body.name.strip(), (body.code or "").strip()
    if not name:
        raise HTTPException(422, "Give the printer a name")
    if any(str(x.get("name") or "").strip().lower() == name.lower() for x in _e("GET", "/printers/") or []):
        raise HTTPException(409, f"There is a printer named {name} already")
    if k["serial"] and not (body.serial or "").strip():
        raise HTTPException(422, "Give the printer's serial number")
    if k["code_needed"] and not code and body.kind != "bambu":     # Bambu Lab: the farm can read it from a signed-in account
        raise HTTPException(422, "Give the printer's key")
    new = {"connection_type": body.kind, "name": name, "ip_address": body.address}
    port = body.port or k["port"]
    if port and body.kind != "bambu":
        new["moonraker_port"] = port
    if k["serial"]:
        new["serial_number"] = body.serial.strip()
    if code and k["code"]:
        new["access_code" if k["code"] == "access_code" else "moonraker_api_key"] = code
    for key in ("model", "location"):
        if (getattr(body, key) or "").strip():
            new[key] = getattr(body, key).strip()
    if body.kind != "bambu" and not body.anyway:
        try:
            r = _e("POST", "/printers/probe", json={"ip_address": body.address, "connection_type": body.kind, "port": port})
        except HTTPException:
            r = None            # no check on this engine: add it as before
        if r and r.get("ok") is False:
            other = [KIND[s["connection_type"]]["label"] + (f" on port {s['port']}" if s.get("port") else "")
                     for s in r.get("suggestions") or [] if s.get("connection_type") in KIND]
            raise HTTPException(409, f"Nothing answers as {k['label']} at {body.address} on port {port}."
                                + (f" It does answer as {' and as '.join(other)}." if other else " Check the address, and that the printer is on."))
    made = _e("POST", "/printers/", json=new) or {}
    _did(db, p, "farm", f"{name} added to the farm")
    return {"id": made.get("id"), "name": made.get("name") or name}


# ---------------------------------------------------------------- what is kept about a printer

def _mine(db: Session, p: Principal, name: str) -> dict:
    from .mobile_farm import _ask, _farm
    printer_access.require(db, p, name)
    pr = _ask(_farm()._by_name, name)
    printer_access.require(db, p, pr.get("name"))
    return pr


def _kept(pr: dict) -> dict:
    kind = pr.get("connection_type") or "bambu"
    k = KIND.get(kind) or {}
    return {"id": pr.get("id"), "name": pr.get("name"), "kind": kind, "label": k.get("label") or kind, "model": pr.get("model"), "address": pr.get("ip_address"),
            "port": pr.get("moonraker_port") if kind != "bambu" else None, "code": k.get("code"),
            "location": pr.get("location"), "notes": pr.get("notes"), "keep_prints": pr.get("auto_archive") is not False,
            "plate_check": bool(pr.get("plate_detection_enabled")), "camera_rotation": pr.get("camera_rotation") or 0,
            "wear_cost_per_hour": pr.get("wear_cost_per_hour"), "hours_before": pr.get("print_hours_offset") or 0}


@router.get("/printers/{name}/setup")
def setup(name: str, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    return _kept(_mine(db, p, name))


class SetupIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    model: str | None = Field(default=None, max_length=100)
    address: str | None = Field(default=None, max_length=253, pattern=ADDRESS)
    port: int | None = Field(default=None, ge=1, le=65535)
    code: str | None = Field(default=None, max_length=255)      # a new one; it is never read back
    location: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=2000)
    keep_prints: bool | None = None
    plate_check: bool | None = None
    camera_rotation: Literal[0, 90, 180, 270] | None = None
    wear_cost_per_hour: float | None = Field(default=None, ge=0, le=100000)
    hours_before: float | None = Field(default=None, ge=0, le=1000000)


FIELDS = {"name": "name", "model": "model", "address": "ip_address", "port": "moonraker_port", "location": "location", "notes": "notes",
          "keep_prints": "auto_archive", "plate_check": "plate_detection_enabled", "camera_rotation": "camera_rotation",
          "wear_cost_per_hour": "wear_cost_per_hour", "hours_before": "print_hours_offset"}


@router.patch("/printers/{name}/setup")
def setup_change(name: str, body: SetupIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Changes only what is sent."""
    pr = _mine(db, p, name)
    sent = body.model_dump(exclude_unset=True)
    code = (sent.pop("code", None) or "").strip()
    out = {FIELDS[k]: v.strip() if isinstance(v, str) else v for k, v in sent.items()}
    if "name" in out and not out["name"]:
        raise HTTPException(422, "Give the printer a name")
    if out.get("name") and any(x.get("id") != pr["id"] and str(x.get("name") or "").strip().lower() == out["name"].lower() for x in _e("GET", "/printers/") or []):
        raise HTTPException(409, f"There is a printer named {out['name']} already")
    if code:
        kind = KIND.get(pr.get("connection_type") or "bambu") or {}
        if not kind.get("code"):
            raise HTTPException(400, f"{pr['name']} takes no key")
        out["access_code" if kind["code"] == "access_code" else "moonraker_api_key"] = code
    if not out:
        raise HTTPException(400, "Nothing to change")
    now = _e("PATCH", f"/printers/{int(pr['id'])}", json=out) or {}
    _did(db, p, "farm", f"{pr['name']}: settings changed")
    return _kept({**pr, **now})


# ---------------------------------------------------------------- groups

def _group(g: dict, keys: set[str] | None) -> dict:
    rows = [x for x in g.get("printers") or [] if keys is None or str(x.get("id")) in keys]
    return {"id": g["id"], "name": g.get("name"), "description": g.get("description"), "color": g.get("color"),
            "printers": [{"id": x["id"], "name": x.get("name")} for x in rows]}


@router.get("/printer-groups")
def groups(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    keys = printer_access.allowed(db, p)
    r = _e("GET", "/printer-groups") or []
    return {"groups": [_group(g, keys) for g in (r if isinstance(r, list) else r.get("items") or [])]}


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=255)
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    printer_ids: list[int] = Field(default=[], max_length=500)


def _all_printers(db: Session, p: Principal):
    if printer_access.allowed(db, p) is not None:
        raise HTTPException(403, "you use some of the printers: only someone with all of them changes the groups")


@router.post("/printer-groups")
def group_new(body: GroupIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    _all_printers(db, p)
    return _group(_e("POST", "/printer-groups", json=body.model_dump()), None)


@router.put("/printer-groups/{gid}")
def group_change(gid: int, body: GroupIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    _all_printers(db, p)
    return _group(_e("PUT", f"/printer-groups/{gid}", json=body.model_dump()), None)


@router.delete("/printer-groups/{gid}")
def group_delete(gid: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Takes the group away; its printers stay."""
    _all_printers(db, p)
    _e("DELETE", f"/printer-groups/{gid}", expect_json=False)
    return {"ok": True}
