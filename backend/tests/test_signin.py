"""One sign-in (services/signin.py): the sign-in service judges every browser session of the hub's."""
import base64
import json
import re
import time

import httpx
import pytest

from tests.test_teams import session_cookie

HUB = "https://hub.test"


def client():
    from fastapi.testclient import TestClient
    from app.main import app
    return TestClient(app, base_url=HUB, follow_redirects=False)


class SignInService:
    """Authelia as the hub sees it: forward auth for a cookie, and signing out. The clock is the test's own."""
    IDLE, TOTAL, KEPT = 2 * 3600, 12 * 3600, 30 * 24 * 3600

    def __init__(self):
        self.now, self.sessions, self.down, self.asked = int(time.time()), {}, False, []
        self.people = None                             # the logins that exist, or None: everybody

    def sign_in(self, cookie, login, keep=False):
        self.sessions[cookie] = {"login": login, "since": self.now, "seen": self.now, "keep": keep}

    def _live(self, cookie):
        s = self.sessions.get(cookie)
        if not s:
            return None
        ends = s["since"] + (self.KEPT if s["keep"] else self.TOTAL)
        idle = 0 if s["keep"] else s["seen"] + self.IDLE
        if s.get("computer"):
            ends = s["computer"] + self.KEPT
        if self.now >= ends or (idle and self.now >= idle):
            del self.sessions[cookie]
            return None
        return s, idle, ends

    def _computer_session(self, request):
        assert request.headers["authorization"] == "Basic " + base64.b64encode(b"the-hub:the client secret").decode()
        login, since = (json.loads(request.content)[k] for k in ("username", "since"))
        if self.people is not None and login not in self.people or since > self.now + 1:
            return httpx.Response(403)
        cookie = f"computer-{len(self.sessions) + 1}-{time.monotonic_ns()}"
        self.sessions[cookie] = {"login": login, "since": since, "seen": self.now, "keep": True, "computer": self.now}
        return httpx.Response(200, headers={"set-cookie": f"artisanhub_session={cookie}; Domain=hub.test; Path=/; HttpOnly; Secure; SameSite=Lax"})

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("down")
        if request.url.path.endswith("/api/openprinthq/computer/session"):
            return self._computer_session(request)
        cookie = re.search(r"artisanhub_session=([^;]*)", request.headers["cookie"])[1]
        self.asked.append(request.url.path)
        assert request.headers["x-forwarded-uri"] == "/auth/session"
        if request.url.path.endswith("/api/logout"):
            self.sessions.pop(cookie, None)
            return httpx.Response(200, json={"status": "OK"})
        live = self._live(cookie)
        if not live:
            return httpx.Response(401)
        if request.headers.get("x-openprinthq-activity") == "1":
            live[0]["seen"] = self.now
            live = self._live(cookie)
        s, idle, ends = live
        return httpx.Response(200, headers={"Remote-User": s["login"], "Remote-Session-Since": str(s["since"]),
                                            "Remote-Session-Idle": str(idle), "Remote-Session-Ends": str(ends)})


@pytest.fixture()
def service(env, monkeypatch):
    from app import auth
    from app.config import settings
    from app.services import signin
    svc = SignInService()
    monkeypatch.setattr(settings(), "signin_url", "http://authelia:9091/authelia")
    monkeypatch.setattr(settings(), "dev_auth_bypass", False)
    monkeypatch.setattr(settings(), "oidc_issuer", HUB + "/authelia")
    monkeypatch.setattr(settings(), "oidc_client_id", "the-hub")
    monkeypatch.setattr(settings(), "oidc_client_secret", "the client secret")
    monkeypatch.setattr(settings(), "public_url", HUB)
    monkeypatch.setattr(signin, "_http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(svc)))
    monkeypatch.setattr(signin, "_sync", lambda: httpx.Client(transport=httpx.MockTransport(svc)))
    monkeypatch.setattr(signin.time, "time", lambda: svc.now)
    monkeypatch.setattr(signin, "_cache", {})
    monkeypatch.setattr(signin, "_cutoffs", (0.0, {}))
    monkeypatch.setattr(signin, "CACHE_SECONDS", 0)
    monkeypatch.setattr(auth, "_registered", False)
    from app.services import installation
    set_up = {**installation.state(), "setup_complete": True}
    monkeypatch.setattr(installation, "state", lambda: set_up)
    return svc


def person(name, role="owner"):
    from app.db import session_scope
    from app.models import Membership, User
    from app.tenant import bind_session
    with session_scope() as db:
        bind_session(db, None, True)
        u = User(sub=f"signin-{name}", email=f"{name}@hub.test", username=name, name=name, platform_admin=role == "owner")
        db.add(u)
        db.flush()
        db.add(Membership(team_id=1, user_id=u.id, role=role))
        return u.id


@pytest.fixture()
def james(service):
    """A browser signed in as james, with the hub's cookie and the sign-in service's."""
    name = f"james{len(service.sessions)}-{time.monotonic_ns()}"
    uid = person(name)
    service.sign_in("cookie-1", name)
    c = client()
    c.cookies.set("ahub", session_cookie({"uid": uid, "login": name}))
    c.cookies.set("artisanhub_session", "cookie-1")
    c.login, c.uid = name, uid
    return c


def test_one_session_for_the_hub(service, james):
    assert james.get("/api/me").status_code == 200
    # The hub's own cookie alone is nobody's: signed out at the sign-in service means signed out here.
    service.sessions.clear()
    assert james.get("/api/me").status_code == 401


def test_the_hub_ends_when_nobody_does_anything(service, james):
    for _ in range(8):                          # a page left open asks for things all the time
        service.now += 15 * 60 - 1
        assert james.get("/api/stats").status_code != 401
    service.now += 60
    assert james.get("/api/me").status_code == 401
    assert james.get("/devices").headers["location"].startswith("/auth/login?next=")


def test_someone_there_keeps_it_until_the_total(service, james):
    start = service.now
    while service.now < start + 12 * 3600 - 3600:
        service.now += 3600
        assert james.post("/auth/activity").json()["signed_in"]
    service.now = start + 12 * 3600 - 1
    assert james.get("/api/me").status_code == 200
    service.now += 1
    assert james.post("/auth/activity").json() == {"signed_in": False}
    assert james.get("/api/me").status_code == 401


def test_opening_a_page_counts_and_a_frame_does_not(service, james):
    service.now += 7000
    james.get("/devices", headers={"Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe"})
    assert service.sessions["cookie-1"]["seen"] < service.now
    james.get("/devices", headers={"Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document"})
    assert service.sessions["cookie-1"]["seen"] == service.now


def test_keep_me_signed_in_lasts_thirty_days_everywhere(service, james):
    service.sign_in("cookie-1", james.login, keep=True)
    service.now += 29 * 24 * 3600
    assert james.get("/api/me").status_code == 200
    assert james.get("/auth/session").json()["idle_in"] is None
    service.now += 24 * 3600
    assert james.get("/api/me").status_code == 401


def test_asking_how_long_does_not_make_it_longer(service, james):
    service.now += 3600
    r = james.get("/auth/session")
    assert r.headers["cache-control"] == "no-store"
    assert r.json()["idle_in"] == 3600 and r.json()["ends_in"] == 11 * 3600
    assert james.login not in r.text
    assert james.get("/auth/session").json()["idle_in"] == 3600


def test_someone_else_at_the_sign_in_service_is_not_let_in_as_the_person_before(service, james):
    service.sign_in("cookie-1", "someone-else")
    assert james.get("/api/me").status_code == 401


def test_a_made_up_key_beside_the_cookies_does_not_skip_the_check(service, james):
    service.sessions.clear()
    for h in ({"X-Api-Key": "ahx"}, {"Authorization": "Bearer ahx"}, {"X-Api-Key": "ahk_x"}):
        assert james.get("/api/me", headers=h).status_code == 401, h


def test_when_the_sign_in_service_does_not_answer_nobody_gets_in_and_nobody_is_signed_out(service, james):
    service.down = True
    r = james.get("/api/me")
    assert r.status_code == 503 and "ahub=null" not in r.headers.get("set-cookie", "")
    assert james.get("/", headers={"Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document"}).status_code == 503
    assert james.get("/auth/session").status_code == 503
    service.down = False
    assert james.get("/api/me").status_code == 200


def test_signing_out_ends_it_at_the_sign_in_service_and_clears_the_browser(service, james):
    james.cookies.set("pv_token", "models")
    r = james.get("/auth/logout")
    assert service.sessions == {}
    assert r.headers["location"] == f"{HUB}/authelia/?rd=https%3A%2F%2Fhub.test%2F"
    assert r.headers["cache-control"] == "no-store"
    cleared = r.headers.get_list("set-cookie")
    for name in ("ahub", "artisanhub_session", "pv_token"):
        assert any(c.startswith(name + "=") and ("Max-Age=0" in c or "1970" in c) for c in cleared), (name, cleared)


def test_a_kept_picture_is_asked_for_again_every_time(service, james):
    from pathlib import Path

    from app import tenant
    from app.config import settings
    from app.db import session_scope
    from app.models import Image, Model
    path = Path(settings().data_dir) / "kept" / "a.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"a picture")
    with session_scope() as db:
        tenant.bind_session(db, None, True)
        m = Model(name="Kept", code=f"KEPT-{time.monotonic_ns()}", slug=f"kept-{time.monotonic_ns()}", team_id=1)
        db.add(m)
        db.flush()
        img = Image(model_id=m.id, team_id=1, sha256="kept-a", filename="a.png", role="gallery", store_rel="kept/a.png")
        db.add(img)
        db.flush()
        url = f"/media/{img.id}/original"
    r = james.get(url)
    assert r.status_code == 200 and r.content == b"a picture" and r.headers["cache-control"] == "private, no-cache"
    again = james.get(url, headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304 and again.content == b"" and "content-length" not in again.headers
    service.sessions.clear()
    assert james.get(url, headers={"If-None-Match": r.headers["etag"]}).status_code == 401


def test_sensitive_steps_ask_for_the_password_again(service, james):
    pair = lambda: james.post("/api/mobile/v1/pairings", json={"access": "view", "days": 30})  # noqa: E731
    assert pair().status_code == 200
    service.now += 9 * 60
    assert pair().status_code == 200
    service.now += 60 + 1
    r = pair()
    assert r.status_code == 403 and r.headers["sign-in-again"] == "1" and r.json()["detail"] == "Sign in again to add a phone."
    for method, path, body in (("post", "/api/keys", {"name": "x"}),
                               ("post", "/api/mobile/v1/keys", {"name": "x", "scopes": ["read"]}),
                               ("post", "/api/clip/v1/keys", {"name": "x"}),
                               ("post", "/api/mobile/v1/tv/approve", {"code": "ABCD-EFGH"}),
                               ("post", "/api/team/invites", {"email": "a@hub.test"}),
                               ("patch", "/api/team/members/1", {"role": "owner"}),
                               ("put", "/api/team/members/1/printers", {"printers": "all"}),
                               ("post", "/api/platform/people", {"email": "a@hub.test"})):
        r = getattr(james, method)(path, json=body)
        assert r.status_code == 403 and r.headers.get("sign-in-again") == "1", (path, r.status_code, r.text)
    # Typing the password again is all it takes, and being at the page is not.
    james.post("/auth/activity")
    assert pair().status_code == 403
    service.sessions["cookie-1"]["since"] = service.now
    assert pair().status_code == 200


def test_a_key_still_makes_what_it_may_without_a_password(service, james):
    key = james.post("/api/mobile/v1/keys", json={"name": "setup", "scopes": ["admin", "api_keys"]})
    if key.status_code != 200:
        key = james.post("/api/keys", json={"name": "setup", "scopes": ["admin"]})
    raw = key.json()["key"]
    service.sessions.clear()
    c = client()
    r = c.get("/api/stats", headers={"Authorization": f"Bearer {raw}", "X-Hub-Instance": "add-on"})
    assert r.status_code == 200, r.text


def test_a_new_password_ends_the_sign_ins_from_before(service, james):
    from app.db import session_scope
    from app.services import signin
    assert james.get("/api/me").status_code == 200
    service.sessions["cookie-1"]["since"] -= 60
    with session_scope() as db:
        signin.sign_out_everywhere(db, james.login)
        db.commit()
    assert james.get("/api/me").status_code == 401
    assert "cookie-1" not in service.sessions, "it is over at the sign-in service too, so for every app"


def test_a_stranger_sees_nothing(service):
    c = client()
    for path in ("/", "/index.html", "/devices", "/settings", "/setup", "/api/docs"):
        r = c.get(path)
        assert r.status_code in (302, 307) and "/auth/login" in r.headers["location"], (path, r.status_code)
    assert c.get("/api/openapi.json").status_code == 401
    assert c.get("/redoc").status_code == 307
    nav = c.get("/api/nav/v1").json()
    assert nav["groups"] == [] and nav["installation"] is None
    assert c.get("/auth/session").json() == {"signed_in": False}


def test_going_to_sign_in_comes_back_to_the_same_page(service):
    r = client().get("/devices?add=phone&x=1")
    assert r.headers["location"] == "/auth/login?next=%2Fdevices%3Fadd%3Dphone%26x%3D1"


@pytest.fixture()
def openid(service, monkeypatch):
    """The sign-in service's OpenID Connect side: it takes a state it was given, and says who signed in."""
    from authlib.integrations.base_client import OAuthError
    from fastapi.responses import RedirectResponse
    from app import auth

    class Client:
        who, asked = "", {}

        async def authorize_redirect(self, request, redirect_uri, **kw):
            self.asked = kw
            request.session["_state"] = kw["state"]          # one at a time, as authlib keeps them
            return RedirectResponse(f"{HUB}/authelia/?state={kw['state']}")

        async def authorize_access_token(self, request):
            if request.session.pop("_state", None) != request.query_params["state"]:
                raise OAuthError("mismatching_state")
            return {"userinfo": {"sub": f"signin-{self.who}", "email": f"{self.who}@hub.test",
                                 "preferred_username": self.who, "groups": ["hub-users"]}}
    c = Client()
    monkeypatch.setattr(auth, "_client", lambda: c)
    monkeypatch.setattr(auth, "allowed_groups", lambda: set())
    return c


def test_each_tab_comes_back_to_its_own_page(service, openid):
    openid.who = f"tabs{time.monotonic_ns()}"
    person(openid.who)
    c = client()
    c.cookies.set("artisanhub_session", "cookie-t")
    states = []
    for page in ("/orders?x=1", "/devices#phone"):
        c.get("/auth/login", params={"next": page})
        states.append(openid.asked["state"])
    service.sign_in("cookie-t", openid.who)
    # The newest one's sign-in is the one the cookie holds; the other tab finds it is signed in already.
    assert c.get("/auth/callback", params={"state": states[1]}).headers["location"] == "/devices#phone"
    assert c.get("/api/me").status_code == 200
    assert c.get("/auth/callback", params={"state": states[0]}).headers["location"] == "/orders?x=1"
    # The sign-in service reads 4 KB of headers in all, so the page is not in what it is sent.
    assert all(len(s) < 40 for s in states)


def test_a_sign_in_that_cannot_finish_is_tried_once_more_and_then_says_so(service, openid):
    c = client()
    c.get("/auth/login", params={"next": "/orders"})
    state = openid.asked["state"]
    c.get("/auth/login")
    r = c.get("/auth/callback", params={"state": state})
    assert r.headers["location"] == "/auth/login?retry=1&next=%2Forders"
    c.get(r.headers["location"])
    state = openid.asked["state"]
    c.cookies.delete("ahub")
    assert c.get("/auth/callback", params={"state": state}).status_code == 400


@pytest.mark.parametrize("bad", ["//evil.test", "/\\evil.test", "https://evil.test", "/\t/evil.test", "/auth/logout", ""])
def test_signing_in_never_leads_off_the_hub(service, openid, bad):
    openid.who = f"off{time.monotonic_ns()}"
    person(openid.who)
    c = client()
    c.get("/auth/login", params={"next": bad})
    assert c.get("/auth/callback", params={"state": openid.asked["state"]}).headers["location"] == "/"


def test_not_typing_the_password_again_goes_back_to_the_page(service, openid, james):
    from authlib.integrations.base_client import OAuthError
    james.get("/auth/login", params={"next": "/devices?add=phone&days=30#phone", "again": 1})

    async def cancel(_request):
        raise OAuthError("access_denied")
    openid.authorize_access_token = cancel
    r = james.get("/auth/callback", params={"state": openid.asked["state"], "error": "access_denied"})
    assert r.headers["location"] == "/devices", "the page, without asking again"
    assert james.get("/api/me").status_code == 200


def test_new_passwords_keep_what_the_hub_locked(env, monkeypatch):
    """The installer changes the hub's session secret, which locks the connected services, and passes the old key."""
    from sqlalchemy import text
    from app.config import settings
    from app.db import engine, session_scope
    from app.models import Connection
    from app.services import connections as c
    old = "hub-connections:" + settings().session_secret
    locked = c.encrypt({"token": "kept"})
    with session_scope() as db:
        db.query(Connection).filter_by(team_id=1, kind="inventree").delete()
        db.add(Connection(team_id=1, kind="inventree", config={}, secrets_enc=locked))
    monkeypatch.setattr(settings(), "session_secret", "another-secret")
    assert c.decrypt(locked) == {}, "the new key alone does not open it"
    monkeypatch.setattr(settings(), "connection_key_old", old)
    assert c.decrypt(locked) == {"token": "kept"}
    with engine().connect() as con:
        assert c.renew_keys(con) >= 1 and c.renew_keys(con) == 0, "other tests may have left a service connected too"
        now = con.execute(text("SELECT secrets_enc FROM connection WHERE kind = 'inventree'")).scalar()
        con.rollback()                                       # what the other tests left stays as it was
    with session_scope() as db:
        db.query(Connection).filter_by(team_id=1, kind="inventree").delete()
    monkeypatch.setattr(settings(), "connection_key_old", "")
    assert c.decrypt(now) == {"token": "kept"}, "and the old key is needed no more"


def test_a_sensitive_step_asks_for_the_password(service, openid):
    client().get("/auth/login", params={"next": "/devices", "again": 1})
    assert openid.asked["max_age"] == 1 and "prompt" not in openid.asked, "the password, and no page asking to allow it"
    client().get("/auth/login", params={"next": "/devices"})
    assert "max_age" not in openid.asked


def test_every_route_with_anything_in_it_needs_someone(service):
    """The routes anyone may call, one by one. A new one fails here until it is looked at and added."""
    from app.main import app
    from app import auth

    def calls(dep):
        for d in dep.dependencies:
            yield d.call
            yield from calls(d)
    public = set()
    for r in app.routes:
        if hasattr(r, "dependant") and not {auth.current, auth.signed_in_user} & set(calls(r.dependant)):
            public.add(r.path)
    assert public == {
        "/auth/login", "/auth/callback", "/auth/logout", "/auth/session", "/auth/activity",
        "/auth/computer",       # opens with a connected computer's one-time ticket (docs/desktop-app.md)
        # a password, by a link or the current one
        "/account/password", "/account/password/change", "/account/password/{token}",
        # two-factor sign-in: sends to sign in; without the phone, a password and a recovery code
        "/account/two-factor", "/account/two-factor/codes", "/account/two-factor/off", "/account/two-factor/lost",
        # first run and its checks
        "/api/setup/v1/status", "/api/setup/v1/initialize", "/api/setup/v1/reach/{token}", "/healthz",
        # shops call these with a signature; a picture in a shop's listing has its own token
        "/hooks/woo", "/hooks/woo/{team_slug}", "/hooks/shopify", "/hooks/shopify/{team_slug}", "/hooks/etsy",
        "/hooks/etsy/{team_slug}", "/hooks/openprinthq", "/hooks/openprinthq/{team_slug}", "/oauth/etsy/callback",
        "/public/img/{image_id}/{token}.jpg",
        # apps that sign in on their own (OAuth, one-time codes), and what they need first
        "/mcp", "/oauth/register", "/oauth/authorize", "/oauth/token", "/oauth/revoke",
        "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/openid-configuration/mcp", "/.well-known/oauth-authorization-server",
        "/.well-known/oauth-authorization-server/mcp", "/api/mobile/v1/tv/start", "/api/mobile/v1/tv/poll",
        "/api/mobile/v1/desktop/hello", "/api/mobile/v1/desktop/signin/start", "/api/mobile/v1/desktop/signin/poll",
        "/api/mobile/v1/pair/{code}", "/api/mobile/v1/pair/{code}/claim", "/pair",
        "/phone-admin",         # sends to sign in; opens the admin pages for the person of the phone only (services/phone_admin.py)
        "/l/{code}", "/get-app",
        "/get-app/openprinthq.apk", "/get-app/artisan-hub.apk", "/.well-known/assetlinks.json",
        "/.well-known/apple-app-site-association", "/api/invites/{token}",
        # the look of the sign-in pages; an empty sidebar
        "/api/theme/look", "/api/brand/v1", "/api/brand/v1/wordmark", "/api/nav/v1",
        # sends to sign in / serves the front end's own files
        "/api/docs", "/{path:path}"}


# ---------- without the sign-in service ----------

def test_without_the_service_the_hub_keeps_the_same_limits(env, monkeypatch):
    from app.config import settings
    from app.services import signin
    monkeypatch.setattr(settings(), "dev_auth_bypass", False)
    now = [int(time.time())]
    monkeypatch.setattr(signin.time, "time", lambda: now[0])
    uid = person(f"own{time.monotonic_ns()}")

    def ask(**session):
        c = client()
        c.cookies.set("ahub", session_cookie({"uid": uid, **session}))
        return c.get("/api/me").status_code
    assert ask() == 401, "a cookie from before the limits"
    assert ask(since=now[0] - 3600, seen=now[0] - 7199) == 200
    assert ask(since=now[0] - 9000, seen=now[0] - 7200) == 401
    assert ask(since=now[0] - 12 * 3600 + 1, seen=now[0]) == 200
    assert ask(since=now[0] - 12 * 3600, seen=now[0]) == 401


def test_a_new_connection_key_takes_over_from_the_old_one(env, monkeypatch):
    from app.config import settings
    from app.services import connections
    old = "hub-connections:" + settings().session_secret
    tok = connections.encrypt({"token": "t1"})
    monkeypatch.setattr(settings(), "connection_key", "a-new-key")
    assert connections.decrypt(tok) == {}
    monkeypatch.setattr(settings(), "connection_key_old", old)
    assert connections.decrypt(tok) == {"token": "t1"}
    assert connections._fernet().rotate(tok.encode()) and json.loads(
        connections._box("a-new-key").decrypt(connections._fernet().rotate(tok.encode()))) == {"token": "t1"}
