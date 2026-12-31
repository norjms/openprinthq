"""Who is calling, and for which team.

People sign in with Authentik (OIDC); anyone in an allowed group (HUB_USER_GROUPS, plus HUB_ADMIN_GROUP) may use the
hub. Each person belongs to one or more teams with a role (viewer, member, admin, owner). Every request acts on one
team: the X-Hub-Team header (id or slug), else the team chosen in the session, else the last one used.
Machines use team API keys (Authorization: Bearer ahk_...). MCP clients use OAuth access tokens (aht_..., /mcp only).
"""
import hashlib
import re
import secrets
import ssl
from datetime import datetime, timezone
from urllib.parse import quote, unquote, urlsplit

import httpx
from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import ApiKey, Membership, Team, User
from . import tenant
from .services import signin

router = APIRouter()
oauth = OAuth()
_registered = False


def oidc_verify():
    """How the hub checks Authentik's certificate: the system's authorities, plus HUB_OIDC_CA_PEM when set. That is
    for an Authentik whose certificate comes from a private authority, such as one the installer makes for a hub
    used only at home. Public authorities stay trusted either way."""
    pem = (settings().oidc_ca_pem or "").strip()
    if not pem:
        return True
    ctx = ssl.create_default_context()
    ctx.load_verify_locations(cadata=pem)
    return ctx


class Inside(httpx.AsyncBaseTransport):
    """The hub's own calls to the OIDC provider (its addresses, the code for a token, its keys), sent to
    HUB_OIDC_INTERNAL_URL instead of its public address. Behind a proxy the person already runs, that address can have a
    certificate the hub does not know, or lead nowhere from inside. The browser keeps going to the public one, which the
    provider is told, so its answers are the same."""

    def __init__(self, issuer: str, inside: str, inner: httpx.AsyncBaseTransport):
        self.issuer, self.inside, self.inner = issuer.rstrip("/"), inside.rstrip("/"), inner

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        url, public = str(request.url), urlsplit(self.issuer)
        if url == self.issuer or url.startswith(self.issuer + "/"):
            request.url = httpx.URL(self.inside + url[len(self.issuer):])
            request.headers["Host"] = public.netloc
            request.headers["X-Forwarded-Host"], request.headers["X-Forwarded-Proto"] = public.netloc, public.scheme
        return await self.inner.handle_async_request(request)

    async def aclose(self) -> None:
        await self.inner.aclose()


def _way() -> dict:
    s = settings()
    if not s.oidc_internal_url.strip():
        return {"verify": oidc_verify()}
    return {"transport": Inside(s.oidc_issuer, s.oidc_internal_url.strip(), httpx.AsyncHTTPTransport(verify=oidc_verify()))}


def _client():
    global _registered
    s = settings()
    if not _registered:
        oauth.register("authentik", client_id=s.oidc_client_id, client_secret=s.oidc_client_secret,
                       server_metadata_url=s.oidc_issuer.rstrip("/") + "/.well-known/openid-configuration",
                       client_kwargs={"scope": "openid email profile groups",
                                      "code_challenge_method": "S256", **_way()})
        _registered = True
    return oauth.authentik


NO_SIGNIN = ("This hub has no sign-in service yet. OpenPrintHQ keeps no passwords itself: people sign in through an "
             "OpenID Connect provider, such as Authentik. Set HUB_OIDC_ISSUER, HUB_OIDC_CLIENT_ID and "
             "HUB_OIDC_CLIENT_SECRET, then start the hub again.")
GUIDE = "https://github.com/norjms/openprinthq/blob/main/docs/install-by-hand.md#give-people-a-way-to-sign-in"


def signin_ready() -> bool:
    s = settings()
    return bool(s.oidc_issuer.strip() and s.oidc_client_id.strip())


def allowed_groups() -> set[str]:
    s = settings()
    g = {x.strip() for x in (s.user_groups or "").split(",") if x.strip()}
    if s.admin_group:
        g.add(s.admin_group)
    return g


def safe_next(nxt: str | None) -> str:
    """A page of the hub's own name, else the start. Browsers read a backslash as a slash and drop tabs and line
    ends, so "/\\elsewhere" would leave the hub."""
    if not nxt or not nxt.startswith("/") or nxt.startswith("//") or "\\" in nxt or any(ord(c) < 32 for c in nxt):
        return "/"
    try:
        parts = urlsplit(nxt)
    except ValueError:
        return "/"
    if not parts.scheme and not parts.netloc:
        return nxt
    return "/"


def _bring_back(nxt: str) -> str:
    return nxt if nxt.split("?")[0] not in ("/auth/login", "/auth/logout", "/auth/callback") else "/"


@router.get("/auth/login")
async def login(request: Request, next: str = "/", again: int = 0, retry: int = 0):
    """Go to sign in, and come back to next. again=1 asks for the password even when signed in, for a sensitive step."""
    if not signin_ready():
        return HTMLResponse('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width='
                            'device-width"><title>No sign-in service yet</title><body style="font:16px/1.5 system-ui;'
                            'max-width:36rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.4rem">No sign-in '
                            f'service yet</h1><p>{NO_SIGNIN}</p><p><a href="{GUIDE}">How to do this, step by step</a></p>',
                            status_code=503, headers={"Cache-Control": "no-store"})
    # Not prompt=login: Authelia follows that with a page asking to allow OpenPrintHQ to know who you are.
    extra = {"max_age": 1} if again else {}
    # Every open tab goes to sign in at once when the session ends, each with its own page to come back to, while the
    # hub's cookie holds one sign-in under way. So each gets a cookie of its own that only the callback is sent.
    state = secrets.token_urlsafe(24)
    r = await _client().authorize_redirect(request, settings().public_url + "/auth/callback", state=state, **extra)
    r.set_cookie(_back_cookie(state), f"{1 if retry else 0}{quote(_bring_back(safe_next(next)), safe='')}", max_age=3600,
                 path="/auth/callback", httponly=True, samesite="lax", secure=settings().public_url.startswith("https"))
    return r


def _back_cookie(state: str) -> str:
    return "ahub_back_" + re.sub(r"[^A-Za-z0-9]", "", state)[:16]


def _back_to(request: Request) -> tuple[str, bool]:
    """The page this sign-in goes back to, and whether it was a second try. Only ever a page of the hub's own name."""
    v = request.cookies.get(_back_cookie(request.query_params.get("state") or "")) or "0/"
    return _bring_back(safe_next(unquote(v[1:]))), v[0] == "1"


@router.get("/auth/callback")
async def callback(request: Request):
    from authlib.integrations.base_client import OAuthError
    from starlette.concurrency import run_in_threadpool
    nxt, retried = _back_to(request)
    try:
        token = await _client().authorize_access_token(request)
    except OAuthError as e:                # another tab signed in first, or this was started long ago
        if e.error == "access_denied" and request.session.get("uid"):       # Cancel, where the password is asked again
            return RedirectResponse(nxt.split("?")[0].split("#")[0])
        if request.session.get("uid") or not retried:
            return RedirectResponse(nxt if request.session.get("uid") else f"/auth/login?retry=1&next={quote(nxt, safe='')}")
        raise HTTPException(400, "Signing in did not work. Check that this browser accepts cookies, then open "
                                 "OpenPrintHQ again.") from None
    info = token.get("userinfo") or await _client().userinfo(token=token)
    groups = info.get("groups") or []
    allowed = allowed_groups()
    if allowed and not (allowed & set(groups)) and not await run_in_threadpool(_has_invite, info.get("email")):
        return _not_invited()
    user_id = await run_in_threadpool(_login_user, dict(info), list(groups))
    request.session.clear()          # new session on sign-in
    request.session["uid"] = user_id
    signin.started(request.session, info.get("preferred_username"))
    signin.forget(request.cookies.get(settings().signin_cookie))
    r = RedirectResponse(nxt)
    r.delete_cookie(_back_cookie(request.query_params.get("state") or ""), path="/auth/callback")
    return r


def _not_invited():
    """A login that works, for someone who is not in this hub (any more): said on a page, with a way to sign in as
    somebody else."""
    from .routers.account import _page
    return _page("<h1>You are not in this hub</h1><p>Your sign-in works, but nobody has given it access to this hub, or"
                 " the access was taken back. Ask the person who runs the hub to invite you.</p>"
                 '<p class="back"><a href="/auth/logout">Sign in as someone else</a></p>', 403)


def _has_invite(email: str | None) -> bool:
    """Someone with an open invite may sign in even if they are not in an allowed Authentik group."""
    from .db import session_scope
    from .services.teams import pending_invites
    if not email:
        return False
    with session_scope() as db:
        tenant.bind_session(db, None, True)
        return bool(pending_invites(db, email))


def _login_user(info: dict, groups: list[str]) -> int:
    from .db import session_scope
    from .services.teams import upsert_user
    with session_scope() as db:
        tenant.bind_session(db, None, True)
        return upsert_user(db, info, groups).id


@router.get("/auth/session")
async def session_state(request: Request):
    """How long this browser session still lasts, for the pages (static/session-guard.js). Asking does not renew it."""
    try:
        live = await signin.check(request, fresh=True)
    except signin.Unavailable:
        return signin.unavailable(request)
    if live is None:
        request.session.clear()
        if settings().dev_auth_bypass:           # a hub without sign-in: there is nothing for the pages to watch
            return Response('{"signed_in": null}', media_type="application/json")
    return Response(signin.as_json(live), media_type="application/json", headers={"Cache-Control": "no-store"})


@router.post("/auth/activity")
async def activity(request: Request):
    """Someone is at this page: the idle limit starts over."""
    if (request.headers.get("sec-fetch-site") or "same-origin") != "same-origin":
        raise HTTPException(403, "only OpenPrintHQ's own pages may say so")
    try:
        live = await signin.check(request, activity=True)
    except signin.Unavailable:
        return signin.unavailable(request)
    if live is None:
        request.session.clear()
    return Response(signin.as_json(live), media_type="application/json", headers={"Cache-Control": "no-store"})


# Cookies of the apps that keep one of their own, by name and path: signing out ends those too.
APP_COOKIES = (("pv_token", "/"), ("oidc_state", "/"), ("oidc_nonce", "/"))


@router.get("/auth/logout")
async def logout(request: Request, next: str = "/"):
    """Sign out of all of OpenPrintHQ: the sign-in service's session, the hub's, and what the browser kept."""
    s = settings()
    cookie = request.cookies.get(s.signin_cookie)
    request.session.clear()
    target = s.oidc_logout_url or s.oidc_issuer.rstrip("/") + "/end-session/"
    if signin.one_sign_in():
        try:
            await signin.end(cookie)
            back = s.public_url.rstrip("/") + _bring_back(safe_next(next))
            target = f"{s.oidc_issuer.rstrip('/')}/?rd={quote(back, safe='')}"
        except signin.Unavailable:
            pass                           # its own sign-out page then does it
    r = RedirectResponse(target)
    r.headers["Cache-Control"] = "no-store"
    if signin.one_sign_in():
        r.delete_cookie(s.signin_cookie, path="/", domain=urlsplit(s.public_url).hostname, secure=True, httponly=True)
        for name, path in APP_COOKIES:
            r.delete_cookie(name, path=path, secure=True, httponly=True)
    return r


def hash_key(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def new_api_key(db: Session, name: str, scopes=None, team_id: int | None = None, user_id: int | None = None) -> str:
    prefix = secrets.token_hex(4)
    raw = f"ahk_{prefix}_{secrets.token_urlsafe(32)}"
    db.add(ApiKey(name=name, prefix=prefix, hash=hash_key(raw), scopes=scopes or ["read", "write"],
                  team_id=team_id or tenant.require_team(db), user_id=user_id))
    db.flush()
    return raw


class Principal(dict):
    @property
    def actor(self):
        return self.get("username") or self.get("email") or self.get("name") or "api"

    @property
    def team_id(self) -> int:
        return self["team_id"]


LEGACY = {"read": "view", "write": "models", "admin": "settings"}


def _perms(p: list[str]) -> dict:
    return {"perms": list(p), "scopes": list(p)}


NO_PRINTERS = "you have no printers on this farm yet: an owner picks them for you on the People page"


def _none_yet(db: Session, user_id: int, m) -> bool:
    """Has nobody picked a printer for this person? The hub's owners always have all of them."""
    u = db.get(User, user_id) if m.no_printers else None
    return bool(m.no_printers and not (u and u.platform_admin))


def _held(db: Session, user_id: int, m) -> list[str]:
    """What a person may do right now (Membership.live_perms)."""
    return m.live_perms if _none_yet(db, user_id, m) else m.effective_perms


def _bind(request: Request, db: Session, p: Principal) -> Principal:
    tenant.bind_session(db, p["team_id"])
    request.state.principal = p
    return p


def _dev_principal(db: Session) -> Principal:
    tid = 1
    team = db.get(Team, tid)
    from .models import PERMS
    return Principal(username="dev", name="dev", kind="user", user_id=None, team_id=tid, team_slug=team.slug if team else "",
                     team_name=team.name if team else "", role="owner", platform_admin=True, **_perms(list(PERMS)))


def current(request: Request, db: Session = Depends(get_db)) -> Principal:
    from .services.teams import membership, pick_team
    auth = request.headers.get("authorization") or ""
    raw = auth[7:] if auth.lower().startswith("bearer ") else request.headers.get("x-api-key")
    if raw and raw.startswith("ahk_"):
        parts = raw.split("_")
        if len(parts) >= 3:
            k = db.execute(select(ApiKey).where(ApiKey.prefix == parts[1], ApiKey.revoked.is_(False))).scalar()
            if k and secrets.compare_digest(k.hash, hash_key(raw)) and k.team_id:
                from .services import phone_admin
                from .services.teams import perms_for_scopes
                now_ = datetime.now(timezone.utc)
                if k.expires_at and (k.expires_at if k.expires_at.tzinfo else k.expires_at.replace(tzinfo=timezone.utc)) <= now_:
                    raise HTTPException(401, "this API key has expired")
                inst = (request.headers.get("x-hub-instance") or "").strip()[:120]
                if k.instance_id:
                    if not inst or not secrets.compare_digest(inst, k.instance_id):
                        raise HTTPException(401, "this API key belongs to another app instance (X-Hub-Instance)")
                elif k.bind_instance:
                    if not inst:
                        raise HTTPException(401, "this key ties itself to the first app instance that uses it: send X-Hub-Instance")
                    k.instance_id = inst
                perms = perms_for_scopes(k.scopes or [])
                role, none = None, False
                # The admin pages on an iPad: closed to every key, and open for a few minutes to the one whose person
                # typed their password for it (services/phone_admin.py).
                admin_page, opened = bool(request.scope.get("state", {}).get("admin_page")), False
                if k.user_id:   # a person's key never outranks the person, and stops when they leave the team
                    m = membership(db, k.team_id, k.user_id)
                    if not m:
                        raise HTTPException(401, "the person who made this key is no longer in the team")
                    role, none = m.role, _none_yet(db, k.user_id, m)
                    perms = [x for x in perms if x in _held(db, k.user_id, m)]
                    if admin_page and phone_admin.is_open(db, k):
                        perms, opened = _held(db, k.user_id, m), True
                # clip: the browser add-on's key. It can only add models by link and send their files
                # (routers/clipper.py), and only while its person may add models.
                if "clip" in (k.scopes or []) and k.user_id and "models" in (m.effective_perms if m else []):
                    perms = [*perms, "clip"]
                k.last_used_at = datetime.now(timezone.utc)
                k.last_ip = (request.client.host if request.client else None)
                # owner: the hub owner's own key may provision teams and people (the person must still be the owner)
                owner = False
                if "owner" in (k.scopes or []) and k.user_id:
                    u = db.get(User, k.user_id)
                    owner = bool(u and u.platform_admin)
                if admin_page:
                    if not opened:
                        raise HTTPException(403, phone_admin.CLOSED, headers={phone_admin.HEADER: "1"})
                    owner = db.get(User, k.user_id).platform_admin
                db.commit()
                team = db.get(Team, k.team_id)
                return _bind(request, db, Principal(username=f"api:{k.name}", kind="api", user_id=k.user_id, team_id=k.team_id,
                                                    team_slug=team.slug, team_name=team.name, role=role,
                                                    platform_admin=owner, key_id=k.id, key_scopes=list(k.scopes or []),
                                                    no_printers=none,
                                                    **_perms(perms)))
        raise HTTPException(401, "invalid API key")
    if raw and raw.startswith("aht_"):
        # OAuth access tokens are issued to MCP clients and are only accepted on the MCP endpoint.
        if request.url.path.rstrip("/") == "/mcp":
            from .routers.oauth import principal_for
            info = principal_for(db, raw)
            if info:
                return _bind(request, db, Principal(**info, kind="oauth"))
        raise HTTPException(401, "invalid or expired token")
    if settings().dev_auth_bypass and not request.session.get("uid"):
        return _bind(request, db, _dev_principal(db))
    uid = request.session.get("uid")
    user = db.get(User, uid) if uid else None
    if not user:
        raise HTTPException(401, "sign in required")
    picked = pick_team(db, user, request.headers.get("x-hub-team"), request.session.get("team_id"))
    if not picked:
        if request.headers.get("x-hub-team"):
            raise HTTPException(403, "you are not a member of that team")
        raise HTTPException(403, "no_team")
    team, m = picked
    if request.session.get("team_id") != team.id and not request.headers.get("x-hub-team"):
        request.session["team_id"] = team.id
    return _bind(request, db, Principal(username=user.username or user.email, email=user.email, name=user.name, kind="user",
                                        user_id=user.id, team_id=team.id, team_slug=team.slug, team_name=team.name,
                                        role=m.role, platform_admin=user.platform_admin, no_printers=_none_yet(db, user.id, m),
                                        given=m.effective_perms,   # what they may hand on, printers or not
                                        **_perms(_held(db, user.id, m))))


def need_to_stop(p: Principal, printing: bool):
    """Canceling a job that hasn't started is ordering the queue; stopping one that prints is controlling a printer."""
    if printing and "farm_control" not in (p.get("perms") or []):
        raise HTTPException(403, "this job is printing already: stopping it takes the permission to control the printers")


def need(scope: str):
    """Route guard. Also makes the caller's team the current team for everything the route does."""
    perm = LEGACY.get(scope, scope)

    async def dep(p: Principal = Depends(current)) -> Principal:
        if perm == "platform":
            if not p.get("platform_admin"):
                raise HTTPException(403, "only the hub owner can do this")
        elif perm not in (p.get("perms") or []):
            if perm.startswith("farm_") and p.get("no_printers"):
                raise HTTPException(403, NO_PRINTERS)
            from .models import PERMS
            what = PERMS.get(perm, perm).lower()
            raise HTTPException(403, f"you don't have permission to {what[0].lower() + what[1:]}" if p.get("role")
                                else f"this key can't {what}")
        tenant.set_team(p["team_id"])
        return p
    return dep


async def signed_in_user(request: Request, db: Session = Depends(get_db)) -> User:
    """A signed-in person, before any team is picked (invites, team switching, creating a team)."""
    from starlette.concurrency import run_in_threadpool
    uid = request.session.get("uid")
    if not uid and settings().dev_auth_bypass:
        return None
    user = await run_in_threadpool(db.get, User, uid) if uid else None
    if not user:
        raise HTTPException(401, "sign in required")
    return user
