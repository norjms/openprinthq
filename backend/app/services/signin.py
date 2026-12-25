"""One sign-in for the whole of OpenPrintHQ (docs/sign-in.md).

The sign-in service (Authelia, with HUB_SIGNIN_URL) decides who is signed in, for the hub as for the farm, the
desktops, the model library and the installer, which ask it through the proxy. The hub asks it too, about every
request that comes with a browser session, with the service's own cookie, which the browser sends to the hub because
they share a name. The hub's cookie only remembers which person that is. So there is one idle limit, one total limit,
one "Keep me signed in" and one sign-out, and none of them can be kept alive with a cookie of the hub alone.

Without HUB_SIGNIN_URL (another OpenID Connect provider), the hub keeps the same limits itself, in its own signed
cookie: HUB_SESSION_IDLE_MINUTES without anyone doing anything and HUB_SESSION_HOURS in total.

Pages ask for things by themselves all day. Only a page someone opens, or POST /auth/activity, which the pages send
when someone moves, types or clicks (static/session-guard.js), counts as someone being there.
"""
import hashlib
import json
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from fastapi import Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from starlette.requests import HTTPConnection
from starlette.responses import HTMLResponse, JSONResponse

from ..config import settings

log = logging.getLogger("hub.signin")

ACTIVITY = "X-OpenPrintHQ-Activity"
# The path the hub asks the sign-in service about. The installer gives it a rule: anyone signed in.
ASK_PATH = "/auth/session"
CACHE_SECONDS = 3            # a page asks for many things at once; one answer does for them
FRESH_MINUTES = 10           # how long ago the password may have been typed for a sensitive step
# Never asked about: files with nothing of anyone's in them, and the hub's own health.
OPEN_PATHS = ("/_app/", "/theme/", "/healthz", "/session-guard.js", "/favicon.svg")


class Unavailable(Exception):
    """The sign-in service does not answer, so nobody can be let in just now."""


@dataclass(frozen=True)
class Live:
    """A session that is valid now. Times are Unix time; idle is 0 when it has no idle limit."""
    login: str
    since: int
    idle: int
    ends: int


_cache: dict[str, tuple[float, Live | None]] = {}
_client: httpx.AsyncClient | None = None


def one_sign_in() -> bool:
    """Whether the sign-in service judges the hub's sessions."""
    return bool(settings().signin_url)


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=httpx.Timeout(5, connect=2), follow_redirects=False,
                                    limits=httpx.Limits(max_keepalive_connections=20))
    return _client


def _key(cookie: str) -> str:
    return hashlib.sha256(cookie.encode()).hexdigest()


def forget(cookie: str | None) -> None:
    if cookie:
        _cache.pop(_key(cookie), None)


def _headers(cookie: str) -> dict:
    hub = urlsplit(settings().public_url)
    return {"Cookie": f"{settings().signin_cookie}={cookie}", "Accept": "application/json",
            "X-Forwarded-Proto": "https", "X-Forwarded-Host": hub.netloc, "X-Forwarded-Uri": ASK_PATH,
            "X-Forwarded-Method": "GET"}


def _num(r: httpx.Response, name: str) -> int:
    try:
        return int(r.headers.get(name) or 0)
    except ValueError:
        return 0


async def ask(cookie: str | None, activity: bool = False, fresh: bool = False) -> Live | None:
    """What the sign-in service says of this cookie: the session, or None when nobody is signed in with it."""
    if not cookie:
        return None
    key, now = _key(cookie), time.monotonic()
    hit = _cache.get(key)
    if hit and hit[0] > now and not activity and not fresh:
        return hit[1]
    headers = _headers(cookie)
    if activity:
        headers[ACTIVITY] = "1"
    try:
        r = await _http().get(settings().signin_url.rstrip("/") + "/api/authz/forward-auth", headers=headers)
    except httpx.HTTPError as e:
        log.warning("the sign-in service does not answer: %s", type(e).__name__)
        raise Unavailable from e
    if r.status_code >= 500 or r.status_code == 400:
        log.warning("the sign-in service answered %s", r.status_code)
        raise Unavailable
    login = r.headers.get("Remote-User") if r.status_code == 200 else None
    live = Live(login, _num(r, "Remote-Session-Since"), _num(r, "Remote-Session-Idle"),
                _num(r, "Remote-Session-Ends")) if login else None
    if len(_cache) > 5000:
        _cache.clear()
    _cache[key] = (now + CACHE_SECONDS, live)
    return live


async def end(cookie: str | None) -> None:
    """Sign out at the sign-in service: the session is gone there, for every app and every tab."""
    if not cookie:
        return
    forget(cookie)
    try:
        r = await _http().post(settings().signin_url.rstrip("/") + "/api/logout", json={}, headers=_headers(cookie))
        if r.status_code != 200:
            log.warning("signing out answered %s", r.status_code)
    except httpx.HTTPError as e:
        log.warning("signing out: the sign-in service does not answer: %s", type(e).__name__)
        raise Unavailable from e
    finally:
        forget(cookie)


# ---------- a connected computer (routers/desktop.py): signed in until somebody disconnects it ----------

def _sync() -> httpx.Client:
    return httpx.Client(timeout=httpx.Timeout(5, connect=2), follow_redirects=False)


def _post(path: str, cookie: str | None = None, body: dict | None = None) -> httpx.Response:
    headers = _headers(cookie or "")
    if not cookie:
        del headers["Cookie"]
    with _sync() as c:
        return c.post(settings().signin_url.rstrip("/") + path, json=body or {}, headers=headers)


def computer_grant(cookie: str | None) -> str | None:
    """What signs a computer in later, from the session of the person who allows it and has just typed their password.
    None when the sign-in service can't: one from before this, or it does not answer."""
    if not cookie or not one_sign_in():
        return None
    try:
        r = _post("/api/openprinthq/computer", cookie)
        if r.status_code == 200:
            return (r.json().get("data") or {}).get("grant") or None
        log.warning("a grant for a computer answered %s", r.status_code)
    except (httpx.HTTPError, ValueError) as e:
        log.warning("a grant for a computer: %s", type(e).__name__)
    return None


def computer_session(grant: str) -> tuple[str, str] | None:
    """A new session from a grant: (the cookie's value, the Set-Cookie line). None when the grant opens nothing any more."""
    try:
        r = _post("/api/openprinthq/computer/session", body={"grant": grant})
    except httpx.HTTPError as e:
        raise Unavailable from e
    if r.status_code == 403:
        return None
    name = settings().signin_cookie + "="
    line = next((c for c in r.headers.get_list("set-cookie") if c.startswith(name)), None)
    if r.status_code != 200 or not line:
        log.warning("a computer's session answered %s", r.status_code)
        raise Unavailable
    return line[len(name):].split(";", 1)[0], line


def end_computer_session(cookie: str | None) -> None:
    """Best effort: without an answer the session ends by itself within its 30 days, and the hub refuses it before."""
    if not cookie or not one_sign_in():
        return
    forget(cookie)
    try:
        _post("/api/logout", cookie)
    except httpx.HTTPError as e:
        log.warning("ending a computer's session: %s", type(e).__name__)


# ---------- without the sign-in service: the same limits, in the hub's own cookie ----------

def _own(session: dict) -> Live | None:
    s, now = settings(), int(time.time())
    try:
        since, seen = int(session["since"]), int(session["seen"])
    except (KeyError, TypeError, ValueError):
        return None                       # a cookie from before the limits
    live = Live(session.get("login") or "", since, seen + s.session_idle_minutes * 60, since + s.session_hours * 3600)
    return live if now < live.idle and now < live.ends else None


def started(session: dict, login: str | None) -> None:
    """Someone signed in: a new session of the hub's."""
    now = int(time.time())
    session.update({"login": login or "", "since": now, "seen": now})


# ---------- signed out everywhere: a new password ends every sign-in made with the old one ----------

_cutoffs: tuple[float, dict[str, int]] = (0.0, {})
CUTOFF_SECONDS = 30


def _signed_out_since(live: Live) -> bool:
    """Whether everything this person was signed in with has been signed out after this session began."""
    global _cutoffs
    until, by_login = _cutoffs
    if time.monotonic() >= until:
        from sqlalchemy import select
        from ..db import SessionLocal
        from ..models import User
        with SessionLocal() as s:
            rows = s.execute(select(User.username, User.signed_out_at).where(User.signed_out_at.is_not(None))).all()
        by_login = {(u or "").lower(): int((t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp())
                    for u, t in rows}
        _cutoffs = (time.monotonic() + CUTOFF_SECONDS, by_login)
    cut = by_login.get(live.login.lower())
    return cut is not None and live.since < cut


def sign_out_everywhere(db, login: str) -> None:
    """Every sign-in of this person from before now is over, on every computer. Their phones and keys are not
    sign-ins and stay. The caller commits."""
    global _cutoffs
    from sqlalchemy import func, select
    from ..models import User
    for u in db.scalars(select(User).where(func.lower(User.username) == login.lower())):
        u.signed_out_at = datetime.now(timezone.utc)
    _cutoffs = (0.0, {})


def opened_by_a_person(headers) -> bool:
    """A page someone opened themselves, not something a page asked for or a frame inside one."""
    return headers.get("sec-fetch-mode") == "navigate" and headers.get("sec-fetch-dest") == "document"


async def check(conn: HTTPConnection, activity: bool = False, fresh: bool = False) -> Live | None:
    """The browser session on this request if it is valid now, else None."""
    session = conn.session
    if not session.get("uid"):
        return None
    if not one_sign_in():
        live = _own(session)
        if live and await run_in_threadpool(_signed_out_since, live):
            return None
        if live and activity:
            session["seen"] = int(time.time())
            live = _own(session)
        return live
    cookie = conn.cookies.get(settings().signin_cookie)
    live = await ask(cookie, activity, fresh)
    # Someone else signed in at the sign-in service since: the hub's cookie names the wrong person.
    if live and live.login.lower() != (session.get("login") or "").lower():
        return None
    if live and await run_in_threadpool(_signed_out_since, live):
        await end(cookie)
        return None
    return live


class OneSignIn:
    """Before anything else reads the browser session: forget it unless it is valid now. Every route then sees either
    someone who is signed in or nobody."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        conn = HTTPConnection(scope)
        path = scope["path"]
        if not conn.session.get("uid") or path.startswith(OPEN_PATHS):
            return await self.app(scope, receive, send)
        try:
            live = await check(conn, activity=opened_by_a_person(conn.headers))
        except Unavailable:
            if scope["type"] == "http":
                return await unavailable(conn)(scope, receive, send)
            live = None
        if live is None:
            conn.session.clear()
        scope.setdefault("state", {})["live"] = live
        return await self.app(scope, receive, send)


class NoStore:
    """Nothing the hub answers a signed-in person with is shown again without asking the hub: not by the Back button, a
    reload or the next person at the computer. A picture the browser may keep for one person is kept, but the hub is
    asked every time whether it may still be seen (304 when it did not change). Files for everyone stay as they are,
    and so does what a phone or a program with a key gets."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        asked = HTTPConnection(scope).headers
        a_page = "authorization" not in asked and "x-api-key" not in asked
        unchanged = False

        async def wrapped(message):
            nonlocal unchanged
            if message["type"] == "http.response.start":
                headers = [(k.lower(), v) for k, v in message.get("headers", [])]
                names = dict(headers)
                kind = names.get(b"content-type", b"").split(b";")[0].strip()
                if b"cache-control" not in names and kind in (b"application/json", b"text/html"):
                    headers.append((b"cache-control", b"no-store"))
                elif a_page and names.get(b"cache-control", b"").startswith(b"private"):
                    headers = [h for h in headers if h[0] != b"cache-control"]
                    headers.append((b"cache-control", b"private, no-cache"))
                    tag = names.get(b"etag", b"").decode("latin-1")
                    if message["status"] == 200 and tag and tag == asked.get("if-none-match"):
                        unchanged = True
                        message["status"] = 304
                        headers = [h for h in headers if h[0] not in (b"content-length", b"content-type")]
                message["headers"] = headers
            elif unchanged and message["type"] == "http.response.body":
                message = {**message, "body": b""}
            await send(message)
        await self.app(scope, receive, wrapped)


WAIT = "The sign-in service is not answering. Try again in a moment."


def unavailable(conn: HTTPConnection):
    head = {"Retry-After": "5", "Cache-Control": "no-store"}
    if opened_by_a_person(conn.headers) or "text/html" in (conn.headers.get("accept") or ""):
        return HTMLResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OpenPrintHQ</title>'
                            '<meta http-equiv="refresh" content="5"><style>body{margin:0;min-height:100vh;display:grid;'
                            'place-items:center;background:#172028;color:#e8eef2;font:16px/1.5 system-ui,sans-serif}'
                            f'</style></head><body><p>{WAIT}</p></body></html>', 503, head)
    return JSONResponse({"detail": WAIT}, 503, head)


# ---------- a recent sign-in, for sensitive steps ----------

AGAIN = "Sign-In-Again"


def recent(what: str):
    """Route guard for a step that hands out access: the person typed their password in the last FRESH_MINUTES. A
    request judged by an API key passes: there is no password to type, and the key's own permissions decide."""
    from ..auth import current

    async def dep(request: Request, p=Depends(current)) -> None:
        if p.get("kind") != "user" or p.get("user_id") is None:       # a key, or a test hub without sign-in
            return
        if not await typed_lately(request):
            raise HTTPException(403, f"Sign in again to {what}.", headers={AGAIN: "1"})
    return dep


async def typed_lately(request: Request) -> bool:
    try:
        live = await check(request, fresh=True)
    except Unavailable:
        raise HTTPException(503, WAIT) from None
    if live is None:
        raise HTTPException(401, "sign in required")
    return live.since >= time.time() - FRESH_MINUTES * 60


def as_json(live: Live | None) -> str:
    """What the pages are told about the session (GET /auth/session): how long it lasts, in seconds from now, so a
    clock that is wrong in the browser does not matter."""
    if live is None:
        return json.dumps({"signed_in": False})
    now = int(time.time())
    return json.dumps({"signed_in": True, "who": hashlib.sha256(live.login.lower().encode()).hexdigest()[:12],
                       "idle_in": max(0, live.idle - now) if live.idle else None,
                       "ends_in": max(0, live.ends - now) if live.ends else None})
