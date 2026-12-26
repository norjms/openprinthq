"""The desktop app's part of the mobile API (docs/desktop-app.md): connecting a computer, the hub's projects as the files
the slicer opens and saves, and queueing what it sliced. Everything else the app uses is the phone's API.

Connecting a computer. A setup code carries the hub's address and a one-time secret, and signs nobody in: the app starts
a sign-in, the person's own browser opens /connect, and there they allow this computer as themselves. The app, asking
every two seconds, collects its key once. The key is tied to that installation of the app and never holds more than the
person may do. The app proves with a secret of its own that it is the one that started (only its hash is sent first).

The hub's pages in the app. The key stands for the person who allowed the computer, here too: the app asks for a one-time
address with it, opens that in its own window, and is signed in there as them, because the hub tells the sign-in service
who it is (services/signin.py). So connecting is done once: a connected computer never asks for a password again, whatever
is updated, restarted or ends in between, until somebody disconnects it or leaves. Steps that ask for the password again
still do.

Permissions: view to look and open, farm_queue to save files and queue them. Setup codes take api_keys, as phones do.
"""
import hashlib
import re
import secrets
import shutil
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from ..auth import Principal, need
from ..clients.base import ApiError
from ..clients.openprinthq_api import API
from ..config import settings
from ..db import get_db
from ..jobs import event
from ..models import ApiKey, DesktopCode, DesktopComputer, DesktopSignin, Membership, Team, User
from ..services import connections, filament_mapping, phone_slicing, printer_access, signin
from . import mobile_library as ml
from .loose_files import MAX_UPLOAD, _title
from .mobile import KeyBody, _aware, _iso, _make_key, _pair_limit

router = APIRouter(prefix="/api/mobile/v1/desktop", tags=["desktop app"])
pages = APIRouter(include_in_schema=False)
VERSION = 1
SCOPES = ["read", "write"]
SIGNIN_MINUTES = 10
TICKET_SECONDS = 60
DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"      # Crockford's base 32: no I, L, O or U
PROJECT_EXT = (".3mf", ".stl", ".step", ".stp", ".obj")
MODEL_EXT = (".3mf", ".stl", ".step", ".stp", ".obj")


def now() -> datetime:
    return datetime.now(timezone.utc)


def _hash(text: str) -> str:
    return hashlib.sha256((text or "").encode()).hexdigest()


def _hub() -> str:
    return settings().public_url.rstrip("/")


def _person(db: Session, user_id: int | None) -> str:
    u = db.get(User, user_id) if user_id else None
    return (u.name or u.username or u.email or "") if u else ""


# ---------------------------------------------------------------- setup codes

def crc16(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021 if crc & 0x8000 else crc << 1) & 0xFFFF
    return crc


def setup_code(hub: str, secret: bytes) -> str:
    """One word of digits and capital letters that the app reads: OPHQ1, then flags, the 10-byte secret, the port when it
    is not the usual one, the hub's name and a check. The app's libslic3r/OpenPrintHQ/HubCode.cpp reads the same."""
    m = re.fullmatch(r"(https?)://([a-z0-9.-]+)(?::(\d+))?", hub.lower())
    if not m or len(secret) != 10:
        raise ValueError("this hub's address does not fit a setup code")
    port = int(m[3]) if m[3] else 0
    raw = bytes([(1 if port else 0) | (4 if m[1] == "http" else 0)]) + secret + (port.to_bytes(2, "big") if port else b"") + m[2].encode()
    raw += crc16(raw).to_bytes(2, "big")
    bits = "".join(f"{b:08b}" for b in raw)
    bits += "0" * (-len(bits) % 5)
    return "OPHQ1" + "".join(DIGITS[int(bits[i:i + 5], 2)] for i in range(0, len(bits), 5))


class CodeIn(BaseModel):
    hours: int = Field(default=1, ge=1, le=168)
    label: str | None = Field(default=None, max_length=80)


def _code_state(c: DesktopCode) -> str:
    if c.used_at:
        return "used"
    if c.cancelled:
        return "canceled"
    return "expired" if _aware(c.expires_at) <= now() else "waiting"


def _code(c: DesktopCode) -> dict:
    return {"id": c.id, "label": c.label, "made_by": c.made_by, "state": _code_state(c), "expires_at": _iso(c.expires_at),
            "used_at": _iso(c.used_at), "computer": c.computer}


@router.post("/codes")
def make_code(body: CodeIn, db: Session = Depends(get_db), p: Principal = Depends(need("api_keys")),
              _: None = Depends(signin.recent("make a setup code"))):
    """A setup code, shown once. It works for one computer; who uses it signs in as themselves."""
    secret = secrets.token_bytes(10)
    try:
        text = setup_code(_hub(), secret)
    except ValueError as e:
        raise HTTPException(409, str(e)) from None
    c = DesktopCode(code_hash=_hash(secret.hex()), team_id=p.team_id, user_id=p.get("user_id"), made_by=p.actor,
                    label=(body.label or "").strip() or None, expires_at=now() + timedelta(hours=body.hours))
    db.add(c)
    event(db, "api", "Setup code made for the desktop app", actor=p.actor)
    db.commit()
    return {**_code(c), "code": text, "link": f"openprinthq://connect?code={text}"}


@router.get("/codes")
def codes(db: Session = Depends(get_db), p: Principal = Depends(need("api_keys"))):
    rows = db.execute(select(DesktopCode).where(DesktopCode.team_id == p.team_id).order_by(DesktopCode.id.desc()).limit(50)).scalars()
    return {"codes": [_code(c) for c in rows if _code_state(c) in ("waiting", "used")]}


@router.delete("/codes/{cid}")
def cancel_code(cid: int, db: Session = Depends(get_db), p: Principal = Depends(need("api_keys"))):
    c = db.get(DesktopCode, cid)
    if not c or c.team_id != p.team_id:
        raise HTTPException(404)
    if not c.used_at:
        c.cancelled = True
        db.commit()
    return {"ok": True}


def _open_code(db: Session, secret: str) -> DesktopCode:
    c = db.execute(select(DesktopCode).where(DesktopCode.code_hash == _hash((secret or "").lower()))).scalar()
    if not c:
        raise HTTPException(400, "this hub did not make that setup code")
    state = _code_state(c)
    if state != "waiting":
        raise HTTPException(410, {"used": "that setup code was already used", "canceled": "that setup code was canceled",
                                  "expired": "that setup code has expired"}[state] + "; ask for a new one")
    return c


# ---------------------------------------------------------------- signing in

@router.get("/hello")
def hello(request: Request):
    """No sign-in: whether this is a hub the desktop app can sign in to."""
    _pair_limit(request)
    return {"hub": _hub(), "api": VERSION}


class StartIn(BaseModel):
    computer: str = Field(default="Computer", max_length=200)
    system: str = Field(default="", max_length=200)
    version: str = Field(default="", max_length=40)
    challenge: str = Field(pattern=r"^[0-9a-f]{64}$")        # sha256 of a secret only the app has
    code: str | None = Field(default=None, max_length=64)


@router.post("/signin/start")
def signin_start(body: StartIn, request: Request, db: Session = Depends(get_db)):
    _pair_limit(request)
    inst = (request.headers.get("x-hub-instance") or "").strip()[:120]
    if len(inst) < 16:
        raise HTTPException(400, "the app must send its install id (X-Hub-Instance)")
    code = _open_code(db, body.code) if body.code else None
    ident = secrets.token_urlsafe(24)
    db.add(DesktopSignin(request_hash=_hash(ident), challenge=body.challenge, instance_id=inst, code_id=code.id if code else None,
                         computer=" ".join(body.computer.split())[:60] or "Computer", system=" ".join(body.system.split())[:120],
                         version=body.version, expires_at=now() + timedelta(minutes=SIGNIN_MINUTES)))
    db.commit()
    return {"request": ident, "page": f"/connect?request={ident}", "expires_in": SIGNIN_MINUTES * 60, "interval": 2}


def _signin(db: Session, ident: str) -> DesktopSignin:
    s = db.execute(select(DesktopSignin).where(DesktopSignin.request_hash == _hash(ident))).scalar()
    if not s:
        raise HTTPException(404, "this sign-in is not from the desktop app, or is over")
    if s.answer is None and _aware(s.expires_at) <= now():
        raise HTTPException(410, "this sign-in ran out of time; start again in the app")
    return s


class PollIn(BaseModel):
    request: str = Field(max_length=200)
    verifier: str = Field(max_length=200)


@router.post("/signin/poll")
def signin_poll(body: PollIn, request: Request, db: Session = Depends(get_db)):
    """The app asks: pending, or once {state: ready, key, person, team}."""
    from .. import tenant
    s = _signin(db, body.request)
    inst = (request.headers.get("x-hub-instance") or "").strip()[:120]
    if not secrets.compare_digest(_hash(body.verifier), s.challenge) or not secrets.compare_digest(inst, s.instance_id):
        raise HTTPException(403, "this sign-in belongs to another app")
    if s.answer is None:
        return {"state": "pending"}
    if s.answer != "allow":
        raise HTTPException(403, "you chose not to connect this computer")
    if _aware(s.expires_at) <= now():
        raise HTTPException(410, "this sign-in ran out of time; start again in the app")
    if not db.execute(select(Membership.id).where(Membership.team_id == s.team_id, Membership.user_id == s.user_id)).first():
        raise HTTPException(403, "you are no longer on this team")
    won = db.execute(update(DesktopSignin).where(DesktopSignin.id == s.id, DesktopSignin.claimed_at.is_(None)).values(claimed_at=now())).rowcount
    if not won:
        raise HTTPException(410, "this sign-in was already used")
    tenant.bind_session(db, s.team_id)
    with tenant.use_team(s.team_id):
        # The same installation signing in again replaces its own key.
        for old in db.execute(select(DesktopComputer).where(DesktopComputer.team_id == s.team_id, DesktopComputer.user_id == s.user_id,
                                                            DesktopComputer.instance_id == s.instance_id)).scalars().all():
            key = db.get(ApiKey, old.key_id) if old.key_id else None
            if key:
                key.revoked = True
            _end_session(old)
            db.delete(old)
        # The key has no end date: a computer stays connected until somebody disconnects it.
        out = _make_key(db, KeyBody(name=f"{s.computer} (desktop app)", scopes=SCOPES, expires_in_days=None, instance_id=s.instance_id,
                                    bind_instance=False, note="desktop app"), s.team_id, s.user_id, SCOPES)
        db.add(DesktopComputer(team_id=s.team_id, user_id=s.user_id, key_id=out["id"], instance_id=s.instance_id, name=s.computer,
                               system=s.system, version=s.version))
        event(db, "api", f"{s.computer} connected (desktop app)", actor=_person(db, s.user_id) or "api")
    team = db.get(Team, s.team_id)
    person = _person(db, s.user_id)
    db.commit()
    return {"state": "ready", "key": out["key"], "person": person, "team": team.name if team else "", "expires_at": out["expires_at"]}


@router.get("/signin/{ident}")
def signin_look(ident: str, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """For the /connect page: which computer asks, and as whom it would sign in."""
    s = _signin(db, ident)
    code = db.get(DesktopCode, s.code_id) if s.code_id else None
    return {"computer": s.computer, "system": s.system, "version": s.version, "answer": s.answer, "person": _person(db, p.get("user_id")) or p.actor,
            "team": p.get("team_name"), "code_by": code.made_by if code else None, "perms": sorted(p.get("perms") or [])}


class AnswerIn(BaseModel):
    allow: bool


@router.post("/signin/{ident}")
def signin_answer(ident: str, body: AnswerIn, db: Session = Depends(get_db), p: Principal = Depends(need("view")),
                  _: None = Depends(signin.recent("connect a computer"))):
    """The person's answer on /connect. Only somebody signed in in a browser can give it: a key can't make another."""
    if p.get("kind") != "user" or not p.get("user_id"):
        raise HTTPException(403, "only somebody signed in to the hub can allow a computer")
    s = _signin(db, ident)
    if s.answer is not None:
        raise HTTPException(409, "this was already answered")
    if body.allow and s.code_id:
        # The code is used up by the first computer someone allows. One made for another team doesn't open this one.
        c = db.get(DesktopCode, s.code_id)
        if c is None or c.team_id != p.team_id:
            raise HTTPException(403, "that setup code is for another team")
        won = db.execute(update(DesktopCode).where(DesktopCode.id == c.id, DesktopCode.used_at.is_(None), DesktopCode.cancelled.is_(False))
                         .values(used_at=now(), computer=s.computer)).rowcount
        if not won:
            raise HTTPException(410, "that setup code was just used or canceled; ask for a new one")
    s.answer, s.team_id, s.user_id = ("allow" if body.allow else "refuse"), p.team_id, p["user_id"]
    # The app collects its key within a moment; what is left of the ten minutes stays.
    db.commit()
    return {"computer": s.computer, "allowed": body.allow}


# ---------------------------------------------------------------- computers

@router.get("")
def about(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """What the app may show, for the person whose key this is."""
    return {"api": VERSION, "hub": _hub(), "name": p.get("team_name"), "person": _person(db, p.get("user_id")), "pages": bool(_computer(db, p)),
            "spools": True,                      # /jobs takes the loaded spools someone picked
            "settings": True,                    # and hotends, settings, and one spool for several filaments
            "may": {"save": "farm_queue" in (p.get("perms") or []), "queue": "farm_queue" in (p.get("perms") or [])}}


@router.get("/computers")
def computers(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Everybody's computers for those who manage keys, else the caller's own."""
    q = select(DesktopComputer).where(DesktopComputer.team_id == p.team_id).order_by(DesktopComputer.id)
    if "api_keys" not in (p.get("perms") or []):
        q = q.where(DesktopComputer.user_id == p.get("user_id"))
    out = []
    for c in db.execute(q).scalars():
        key = db.get(ApiKey, c.key_id) if c.key_id else None
        if key and not key.revoked:
            out.append({"id": c.id, "name": c.name, "system": c.system, "version": c.version, "person": _person(db, c.user_id),
                        "connected_at": _iso(c.created_at), "last_seen": _iso(key.last_used_at), "expires_at": _iso(key.expires_at),
                        "this_one": p.get("key_id") == key.id})
    return {"computers": out}


def _computer(db: Session, p: Principal) -> DesktopComputer | None:
    return db.execute(select(DesktopComputer).where(DesktopComputer.key_id == p["key_id"])).scalar() if p.get("key_id") else None


def _end_session(c: DesktopComputer):
    signin.end_computer_session(connections.decrypt(c.session_enc).get("cookie"))
    c.session_enc = None


def end_web(db: Session, key_id: int):
    """This key was revoked: the hub's pages on that computer close with it."""
    for c in db.execute(select(DesktopComputer).where(DesktopComputer.key_id == key_id)).scalars():
        _end_session(c)
        c.ticket_hash = None


@router.post("/web")
def web(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """An address that opens the hub's pages in the app's window, signed in. It works once, within a minute."""
    c = _computer(db, p)
    if not c:                                     # a phone's key: its link signs in to the phone's API alone
        raise HTTPException(409, "Connect this computer to your hub, and its pages open here without signing in.")
    ticket = secrets.token_urlsafe(32)
    c.ticket_hash, c.ticket_until = _hash(ticket), now() + timedelta(seconds=TICKET_SECONDS)
    db.commit()
    return {"path": f"/auth/computer?ticket={ticket}"}


@pages.get("/auth/computer")
def open_pages(request: Request, ticket: str = "", next: str = "/", db: Session = Depends(get_db)):
    """The app's window comes here with its ticket and goes on to the page it wanted, as the person it is connected as."""
    from .. import tenant
    from ..auth import safe_next
    tenant.bind_session(db, None, True)
    page = safe_next(next)
    go = RedirectResponse(page)
    go.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    out = RedirectResponse(f"/auth/login?next={quote(page, safe='')}")
    c = db.execute(select(DesktopComputer).where(DesktopComputer.ticket_hash == _hash(ticket))).scalar() if ticket else None
    won = c and _aware(c.ticket_until) > now() and db.execute(
        update(DesktopComputer).where(DesktopComputer.id == c.id, DesktopComputer.ticket_hash == _hash(ticket)).values(ticket_hash=None)).rowcount
    key = db.get(ApiKey, c.key_id) if won and c.key_id else None
    u = db.get(User, c.user_id) if key and c.user_id else None
    if not u or key.revoked or not db.execute(
            select(Membership.id).where(Membership.team_id == c.team_id, Membership.user_id == c.user_id)).first():
        db.commit()
        return out
    # A new password ends every sign-in from before it, but a computer is connected by its key, as a phone is.
    since = max(int(_aware(t).timestamp()) for t in (c.created_at, u.signed_out_at) if t)
    if signin.one_sign_in():
        try:
            made = signin.computer_session(u.username, since)
        except signin.Unavailable:
            db.commit()
            return signin.unavailable(request)
        if not made:                              # no such person there any more
            db.commit()
            return out
        _end_session(c)
        c.session_enc = connections.encrypt({"cookie": made[0]})
        go.headers.append("set-cookie", made[1])
    request.session.clear()
    request.session.update({"uid": c.user_id, "team_id": c.team_id})
    signin.started(request.session, u.username)
    request.session["computer"] = since if signin.one_sign_in() else request.session["since"]
    db.commit()
    return go


def _disconnect(db: Session, c: DesktopComputer, actor: str):
    key = db.get(ApiKey, c.key_id) if c.key_id else None
    if key:
        key.revoked = True
    _end_session(c)
    event(db, "api", f"{c.name} disconnected (desktop app)", actor=actor)
    db.delete(c)
    db.commit()


@router.delete("/computers/{cid}")
def disconnect(cid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    c = db.get(DesktopComputer, cid)
    if not c or c.team_id != p.team_id or (c.user_id != p.get("user_id") and "api_keys" not in (p.get("perms") or [])):
        raise HTTPException(404)
    _disconnect(db, c, p.actor)
    return {"ok": True}


@router.post("/signout")
def signout(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """The app signs out: its own key stops."""
    if p.get("key_id"):
        c = db.execute(select(DesktopComputer).where(DesktopComputer.key_id == p["key_id"])).scalar()
        if c:
            _disconnect(db, c, p.actor)
        else:                                     # signed in with a phone's link
            db.get(ApiKey, p["key_id"]).revoked = True
            db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- projects and files

def _e(method: str, path: str, **kw):
    kw.setdefault("retries", 1)
    return ml._ask(ml._farm().e, method, path, **kw)


def _kind(f: dict) -> str:
    """plate: sliced for a printer; project: the slicer's own file, with its plates and settings; model: the rest."""
    if f.get("sliced") or ml._is_sliced(f):
        return "plate"
    return "project" if str(f.get("filename") or "").lower().endswith(".3mf") else "model"


def _versions(pid: int) -> list[dict]:
    out = []
    for v in (_e("GET", f"/projects/{pid}/versions") or {}).get("versions") or []:
        files = [{"id": f.get("id"), "filename": f.get("filename"), "title": _title(ml.SLICED.sub("", f.get("filename") or "")), "kind": _kind(f),
                  "size": f.get("file_size"), "sliced_for": f.get("sliced_for_model")} for f in v.get("files") or []]
        out.append({"id": v.get("folder_id"), "number": v.get("version"), "is_version": v.get("is_version") is not False, "name": v.get("name"),
                    "at": ml._utc(v.get("created_at")), "by": v.get("created_by_username") or v.get("created_by"), "files": files})
    return out


def _projects() -> list[dict]:
    return [r for r in _e("GET", "/projects/") or [] if not r.get("is_template") and str(r.get("status") or "").lower() != "archived"]


@router.get("/projects")
def projects(_: Principal = Depends(need("view"))):
    rows = [{"id": r.get("id"), "name": r.get("name"), "color": r.get("color"), "updated_at": ml._utc(r.get("updated_at") or r.get("created_at"))}
            for r in _projects()]
    return {"projects": sorted(rows, key=lambda r: r["updated_at"] or "", reverse=True)}


@router.get("/projects/{pid}")
def project(pid: int, p: Principal = Depends(need("view"))):
    d = _e("GET", f"/projects/{pid}") or {}
    return {"id": pid, "name": d.get("name"), "versions": [v for v in _versions(pid) if v["files"]],
            "may": {"save": "farm_queue" in (p.get("perms") or [])}}


@router.get("/files/{fid}/download")
def download(fid: int, _: Principal = Depends(need("view"))):
    """A project or model file for the slicer. A sliced plate has nothing to open."""
    f = _e("GET", f"/library/files/{fid}") or {}
    name = Path(str(f.get("filename") or f"file-{fid}")).name
    if not name.lower().endswith(MODEL_EXT) or ml.SLICED.search(name):
        raise HTTPException(400, "The slicer can't open that file")
    r = ml._ask(ml._farm().request, "GET", f"{API}/library/files/{fid}/download", retries=1, expect_json=False)
    td = tempfile.mkdtemp(dir=settings().data_dir)
    path = Path(td) / "file"
    path.write_bytes(r.content)
    return FileResponse(path, media_type="application/octet-stream", filename=name, background=BackgroundTask(shutil.rmtree, td, True))


@router.post("/files")
def save(file: UploadFile = File(...), project_id: int | None = Form(default=None), project_name: str | None = Form(default=None, max_length=120),
         into_version_id: int | None = Form(default=None), base_version_id: int | None = Form(default=None),
         db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Keep a file the slicer made: in a new version of a project, in the version one sitting made (into_version_id), in a
    new project (project_name), or in the library when none is named.

    base_version_id is the version the person started from. When somebody saved a newer one meanwhile, both are kept and
    conflict names theirs."""
    name = Path((file.filename or "").replace("\\", "/")).name
    if not name.lower().endswith(PROJECT_EXT):
        raise HTTPException(400, "Use a 3MF, STL, STEP or OBJ file")
    farm = ml._farm()
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        dst = Path(td) / "file"
        with open(dst, "wb") as out:
            shutil.copyfileobj(file.file, out)
        size = dst.stat().st_size
        if not size:
            raise HTTPException(400, "That file is empty")
        if size > MAX_UPLOAD:
            raise HTTPException(413, "That file is over 800 MB")
        title, version, conflict = None, None, None
        if project_id is None and (project_name or "").strip():
            made = _e("POST", "/projects/", json={"name": project_name.strip()}) or {}
            project_id, title = made.get("id"), made.get("name")
        if project_id is not None:
            title = title or (_e("GET", f"/projects/{project_id}") or {}).get("name")
            there = _versions(project_id)
            newest = next((v for v in there if v["is_version"]), None)
            if into_version_id is not None and newest and newest["id"] == into_version_id:
                version = newest
                # The project file is the version's one: the newer takes the older one's place.
                stale = [f["id"] for f in version["files"] if f["filename"] == name]
            else:
                stale = []
                if base_version_id is not None and newest and newest["id"] not in (base_version_id, into_version_id):
                    conflict = newest["name"]
                v = _e("POST", f"/projects/{project_id}/versions", json={}) or {}
                version = {"id": v.get("folder_id"), "name": v.get("name"), "number": v.get("version")}
            with open(dst, "rb") as fh:
                up = _e("POST", f"/library/files?folder_id={int(version['id'])}", files={"file": (name, fh, "application/octet-stream")}) or {}
            for old in stale:
                try:
                    farm.delete_library_file(old)
                except ApiError:
                    pass
            fid = up.get("id")
        else:
            fid = (ml._ask(farm.add_library_file, str(dst), name) or {}).get("id")
    event(db, "farm:library", f"{name} saved" + (f" in {title}, {version['name']}" if version else " in the library") + " from the desktop app", actor=p.actor)
    db.commit()
    return {"file_id": fid, "project_id": project_id, "project_name": title, "version_id": version["id"] if version else None,
            "version_name": version["name"] if version else None, "conflict": conflict}


# ---------------------------------------------------------------- filaments

@router.get("/filaments")
def filaments(have: str | None = Query(default=None, max_length=20), _: Principal = Depends(need("view"))):
    """The filaments of the Filament page as the slicer's own kind of vendor: {vendor, version, current, index, files}. With
    `have` the version the app holds, only {version, current: true} when nothing changed."""
    return ml._ask(ml._farm().request, "GET", "/api/filaments/orca", params={"have": have} if have else None, retries=1, timeout=90)


# ---------------------------------------------------------------- queueing

class Spool(BaseModel):
    slot: int = Field(ge=1, le=64)               # the plate's filament
    ams_id: int = Field(ge=0, le=255)            # the loaded slot, as /printers/{name}/loaded names it
    tray_id: int = Field(ge=0, le=15)


class PrintSettings(BaseModel):
    """What the slicer asks when it sends a print. Left out: the farm's own default. The engine drops what a printer can't do."""
    timelapse: Literal["on", "off"] | None = None
    bed_leveling: Literal["auto", "on", "off"] | None = None
    flow_cali: Literal["auto", "on", "off"] | None = None
    nozzle_offset_cali: Literal["auto", "on", "off"] | None = None

    def job(self) -> dict:
        out = {k: v for k, v in (("bed_levelling", self.bed_leveling), ("flow_cali", self.flow_cali),
                                 ("nozzle_offset_cali", self.nozzle_offset_cali)) if v}
        return {**out, **({"timelapse": self.timelapse == "on"} if self.timelapse else {})}


class JobIn(BaseModel):
    file_id: int
    plate: int | None = Field(default=None, ge=1, le=500)
    printer_id: int | None = None                # none: the first free printer of the model it was sliced for
    project_id: int | None = None
    copies: int = Field(default=1, ge=1, le=50)
    hold: bool = False
    now: bool = False                            # ahead of that printer's other jobs
    spools: list[Spool] = Field(default=[], max_length=64)   # what each filament prints from; none: the farm matches them itself
    settled: bool = True                         # false: the spools are what fits now, and are matched again at the job's turn
    hotends: dict[int, int] = Field(default={}, max_length=16)   # H2C: the place in the rack (1 to 6) for a filament group
    settings: PrintSettings = PrintSettings()


@router.post("/jobs")
def queue(body: JobIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """Queue one sliced plate. The farm starts it when a printer is free and its plate is clear; hold leaves it waiting
    until someone releases it. With spools it prints from those, whatever their color."""
    f = _e("GET", f"/library/files/{body.file_id}") or {}
    if not ml._is_sliced(f):
        raise HTTPException(400, "Slice it first: only a sliced file can be printed")
    made_for = f.get("sliced_for_model") or (f.get("file_metadata") or f.get("metadata") or {}).get("sliced_for_model")
    printer = ml._printer(db, p, body.printer_id) if body.printer_id is not None else None
    if printer and phone_slicing.runs_on(made_for, printer) is False:
        raise HTTPException(409, f"This was sliced for {made_for}, not for {printer['name']}")
    if not printer:
        if printer_access.allowed(db, p) is not None:
            raise HTTPException(400, "Choose one of your printers")
        if not made_for:
            raise HTTPException(409, "The file does not say which printer it was sliced for: choose one")
    mapping, needs = None, {}
    if printer and (body.spools or body.now):
        needs = _e("GET", f"/library/files/{body.file_id}/filament-requirements", params={"plate_id": body.plate} if body.plate else None) or {}
    if printer and body.now and not body.hold:
        # Asked to start now, on nozzles that don't fit it, a printer would take the plate and never start.
        size = (f.get("file_metadata") or f.get("metadata") or {}).get("nozzle_diameter")
        why = filament_mapping.nozzle_problem(printer["name"], needs.get("filaments") or [], _e("GET", f"/printers/{printer['id']}/nozzles") or {},
                                              float(size) if isinstance(size, (int, float)) else None)
        if why:
            raise HTTPException(409, why)
    if body.spools:
        if not printer:
            raise HTTPException(400, "Choose a printer to pick its spools")
        loaded = _e("GET", f"/printers/{printer['id']}/loaded") or {}
        try:
            mapping = filament_mapping.chosen(printer["name"], needs.get("filaments") or [], _e("GET", f"/printers/{printer['id']}/status") or {},
                                              loaded.get("slots") or [], [s.model_dump() for s in body.spools], bool(loaded.get("tool_map")))
        except filament_mapping.MappingError as e:
            raise HTTPException(e.status, e.detail)
    job = {"library_file_id": body.file_id, "quantity": body.copies, **({"plate_id": body.plate} if body.plate else {}),
           **({"project_id": body.project_id} if body.project_id else {}), **({"manual_start": True} if body.hold else {}),
           **({"insert_at_top": True} if body.now and not body.hold else {}), **({"ams_mapping": mapping} if mapping else {}),
           **({"filament_confirmed": False} if mapping and not body.settled else {}),
           **({"nozzle_rack_choice": body.hotends} if body.hotends and printer else {}), **body.settings.job(),
           **({"printer_id": printer["id"]} if printer else {"target_model": made_for})}
    made = _e("POST", "/queue/", json=job) or {}
    event(db, "farm:queue", f"{f.get('filename')} queued for {printer['name'] if printer else 'any ' + str(made_for)}"
          + (f", {body.copies} copies" if body.copies > 1 else "") + (", held" if body.hold else "") + " from the desktop app", actor=p.actor)
    db.commit()
    return {"job_id": made.get("id"), "printer": printer["name"] if printer else None, "held": body.hold}
