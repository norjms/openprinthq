"""Two-factor sign-in (services/two_factor.py, routers/two_factor.py): a person turns it on for their own login with an
authenticator app, keeps ten recovery codes, and gets back in with one of them; the hub's owner sees who has it and turns
it off for someone. The sign-in service is a stand-in that answers as OpenPrintHQ's build of Authelia does; the codes
themselves are its business (openprinthq-auth-portal's tests, and the installer's end to end test)."""
import base64
import json
import re
from datetime import datetime, timezone

import httpx
import pytest

from tests.test_password_reset import Lldap
from tests.test_signin import SignInService, client, james, person, service  # noqa: F401  (fixtures)
from tests.test_teams import session_cookie

KEY = "JBSWY3DP" + "EHPK3PXP" * 5 + "ABCD"
RIGHT = "482913"
PAGE, LOST = "/account/two-factor", "/account/two-factor/lost"


class Directory(Lldap):
    def check_password(self, uid, password):
        return bool(password) and self.passwords.get(uid) == password


class Codes:
    """The sign-in service's two-factor part, in front of the rest of it."""

    def __init__(self, rest):
        self.rest, self.on, self.waiting, self.calls, self.old = rest, {}, set(), [], False

    def __call__(self, request):
        part = re.search(r"/api/openprinthq/two-factor/(\w+)$", request.url.path)
        if not part:
            return self.rest(request)
        if self.rest.down:
            raise httpx.ConnectError("down")
        if self.old:                                   # a sign-in service from before it had this
            return httpx.Response(404)
        assert request.headers["authorization"] == "Basic " + base64.b64encode(b"the-hub:the client secret").decode()
        assert not {"origin", "x-forwarded-for"} & set(request.headers)
        body, what = json.loads(request.content), part[1]
        name = (body.get("username") or "").lower()
        self.calls.append((what, name, "artisanhub_session=" in request.headers.get("cookie", "")))
        if what == "people":
            return httpx.Response(200, json={"status": "OK", "data": {"people": [{"username": n, "since": s} for n, s in self.on.items()]}})
        if what == "start":
            if name in self.on:
                return httpx.Response(409)
            self.waiting.add(name)
            return httpx.Response(200, json={"status": "OK", "data": {"key": KEY, "uri": f"otpauth://totp/OpenPrintHQ:{name}?secret={KEY}&issuer=OpenPrintHQ"}})
        if what == "confirm":
            if name not in self.waiting:
                return httpx.Response(410)
            if body["code"] != RIGHT:
                return httpx.Response(422)
            self.waiting.discard(name)
            self.on[name] = self.rest.now
        if what == "off":
            self.on.pop(name, None)
        return httpx.Response(200, json={"status": "OK"})


@pytest.fixture()
def codes(service, monkeypatch):  # noqa: F811
    from app.clients import lldap_api
    from app.routers import account
    from app.services import signin, two_factor
    svc = Codes(service)
    monkeypatch.setattr(signin, "_sync", lambda: httpx.Client(transport=httpx.MockTransport(svc)))
    monkeypatch.setattr(two_factor, "_known", (0.0, False))
    svc.directory = Directory()
    monkeypatch.setattr(lldap_api, "client", lambda: svc.directory)
    account._client_hits.clear()
    yield svc
    account._client_hits.clear()


def shown(page):
    return re.findall(r"<span>([2-9a-z]{4}-[2-9a-z]{4})</span>", page.text)


def turn_on(who):
    assert who.get(PAGE).status_code == 200
    r = who.post(PAGE, data={"code": RIGHT})
    assert r.status_code == 200, r.text
    return shown(r)


def test_someone_turns_it_on_and_gets_recovery_codes_once(codes, james):  # noqa: F811
    assert james.get("/api/me").json()["two_factor"] is True
    r = james.get(PAGE)
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    assert "<title>Two-factor sign-in - OpenPrintHQ</title>" in r.text and "<svg" in r.text
    assert "JBSW Y3DP EHPK 3PXP" in r.text and "otpauth" not in r.text and chr(0x2014) not in r.text
    wrong = james.post(PAGE, data={"code": "000000"})
    assert wrong.status_code == 400 and "That code didn&#x27;t work" in wrong.text and "JBSW Y3DP" in wrong.text
    assert not codes.on
    r = james.post(PAGE, data={"code": f"{RIGHT[:3]} {RIGHT[3:]}"})
    ten = shown(r)
    assert r.status_code == 200 and "Two-factor sign-in is on" in r.text and len(set(ten)) == 10
    assert james.login in codes.on
    # The browser that did it went along, so that it isn't asked for a code at once.
    assert ("confirm", james.login, True) in codes.calls and ("start", james.login, False) in codes.calls
    r = james.get(PAGE)
    assert "Two-factor sign-in is on" in r.text and "Since " in r.text and not shown(r)
    assert james.post(PAGE, data={"code": RIGHT}).headers["location"] == PAGE       # the page sent twice


def test_only_a_hash_of_the_codes_is_kept(codes, james):  # noqa: F811
    from app.db import session_scope
    from app.models import RecoveryCodes
    from app.services import two_factor
    from app.tenant import unscoped
    ten = turn_on(james)
    with session_scope() as db, unscoped():
        row = db.query(RecoveryCodes).filter_by(uid=james.login).one()
        kept = json.dumps([row.salt, row.hashes])
        assert len(row.hashes) == 10 and not any(c in kept or c.replace("-", "") in kept for c in ten)
        assert two_factor.is_code(db, james.login.upper(), ten[3].upper().replace("-", " "))
        assert not two_factor.is_code(db, james.login, "aaaa-aaaa") and not two_factor.is_code(db, james.login, "")
        assert not two_factor.is_code(db, "someone-else", ten[0])


def test_it_asks_for_the_password_first(codes, service, james):  # noqa: F811
    service.now += 11 * 60
    first = f"/auth/login?again=1&next={PAGE}"
    assert james.get(PAGE).headers["location"] == first
    assert james.post(PAGE, data={"code": RIGHT}).headers["location"] == first
    codes.on[james.login] = service.now
    assert james.get(PAGE).status_code == 200                        # saying that it is on gives nothing away
    for step in ("/off", "/codes"):
        assert james.post(PAGE + step).headers["location"] == first
    assert james.login in codes.on
    stranger = client()
    for r in (stranger.get(PAGE), stranger.post(PAGE, data={"code": RIGHT}), stranger.post(PAGE + "/off"), stranger.post(PAGE + "/codes")):
        assert r.status_code == 303 and r.headers["location"] == f"/auth/login?next={PAGE}"


def test_new_codes_take_the_place_of_the_old_ones_and_off_ends_both(codes, james):  # noqa: F811
    from app.db import session_scope
    from app.services import two_factor
    from app.tenant import unscoped
    assert james.post(PAGE + "/codes").headers["location"] == PAGE   # not on: nothing to make them for
    old = turn_on(james)
    new = shown(james.post(PAGE + "/codes"))
    assert len(new) == 10 and not set(new) & set(old)
    with session_scope() as db, unscoped():
        assert two_factor.is_code(db, james.login, new[0]) and not two_factor.is_code(db, james.login, old[0])
    r = james.post(PAGE + "/off")
    assert "Two-factor sign-in is off" in r.text and not codes.on
    with session_scope() as db, unscoped():
        assert not two_factor.is_code(db, james.login, new[0])


def test_a_recovery_code_and_the_password_turn_it_off(codes, james):  # noqa: F811
    ten = turn_on(james)
    codes.directory.users[james.login] = {"id": james.login, "email": f"{james.login}@hub.test", "groups": set()}
    codes.directory.passwords[james.login] = "the right password"
    c = client()
    assert "Lost your phone?" in c.get(LOST).text
    said = set()
    for login, password, code in ((james.login, "another", ten[0]), (james.login, "the right password", "aaaa-aaaa"),
                                  ("nobody", "the right password", ten[0])):
        r = c.post(LOST, data={"login": login, "password": password, "code": code})
        assert r.status_code == 400
        said.add(r.text.replace(login, ""))
    assert len(said) == 1 and codes.on, "the page doesn't say what of it was right"
    r = c.post(LOST, data={"login": f"{james.login}@hub.test", "password": "the right password", "code": ten[7].upper()})
    assert r.status_code == 303 and r.headers["location"] == "/auth/login" and not codes.on
    # Used: every code of that set is gone.
    codes.on[james.login] = 1
    assert c.post(LOST, data={"login": james.login, "password": "the right password", "code": ten[1]}).status_code == 400
    assert codes.on


def test_guessing_without_the_phone_is_limited(codes, james):  # noqa: F811
    from app.routers import account
    turn_on(james)
    data = {"login": james.login, "password": "x", "code": "aaaa-aaaa"}
    c = client()
    assert [c.post(LOST, data=data).status_code for _ in range(6)] == [400] * 5 + [429]
    for _ in range(15):                                             # from other addresses, at the same login
        account._client_hits = {k: v for k, v in account._client_hits.items() if k.startswith("lost-for:")}
        assert c.post(LOST, data=data).status_code == 400
    account._client_hits = {k: v for k, v in account._client_hits.items() if k.startswith("lost-for:")}
    assert c.post(LOST, data=data).status_code == 429


def test_an_added_owner_helps_the_first_one_back_in(codes, service, james):  # noqa: F811
    name = f"olive-{james.login}"
    olive = person(name, "owner")
    service.sign_in("cookie-o", name)
    o = client()
    o.cookies.set("ahub", session_cookie({"uid": olive, "login": name}))
    o.cookies.set("artisanhub_session", "cookie-o")
    turn_on(james)
    assert list(o.get("/api/platform/two-factor").json()["on"]) == [str(james.uid)]
    assert o.delete(f"/api/platform/users/{james.uid}/two-factor").json() == {"user_id": james.uid, "on": False}
    # Signed in as themselves only: a key that reads as an owner gets nothing here.
    from tests.test_teams import H, key_for
    keyed = client().get("/api/platform/two-factor", headers=H(key_for(1, olive)))
    assert keyed.status_code == 403


def test_the_owner_sees_who_has_it_and_turns_it_off(codes, service, james):  # noqa: F811
    name = f"riley-{james.login}"
    riley = person(name, "member")
    service.sign_in("cookie-r", name)
    r = client()
    r.cookies.set("ahub", session_cookie({"uid": riley, "login": name}))
    r.cookies.set("artisanhub_session", "cookie-r")
    ten = turn_on(r)
    assert r.get("/api/platform/two-factor").status_code == 403
    assert r.delete(f"/api/platform/users/{james.uid}/two-factor").status_code == 403
    seen = james.get("/api/platform/two-factor").json()
    assert seen["available"] and seen["on"] == {str(riley): datetime.fromtimestamp(service.now, timezone.utc).isoformat()}
    assert james.delete("/api/platform/users/999999/two-factor").status_code == 404
    assert james.delete(f"/api/platform/users/{riley}/two-factor").json() == {"user_id": riley, "on": False}
    assert not codes.on and james.get("/api/platform/two-factor").json()["on"] == {}
    from app.db import session_scope
    from app.models import Event
    from app.services import two_factor
    from app.tenant import unscoped
    with session_scope() as db, unscoped():
        assert not two_factor.is_code(db, name, ten[0])
        said = [e.message for e in db.query(Event).filter(Event.message.like(f"{name}%")).order_by(Event.id)]
        assert said == [f"{name}: two-factor sign-in on", f"{name}: two-factor sign-in off"]
    service.now += 11 * 60
    late = james.delete(f"/api/platform/users/{riley}/two-factor")
    assert late.status_code == 403 and late.headers["sign-in-again"] == "1"


def test_a_hub_whose_sign_in_service_has_no_such_thing_offers_nothing(codes, james):  # noqa: F811
    codes.old = True
    assert james.get("/api/me").json()["two_factor"] is False
    assert james.get(PAGE).status_code == 409 and client().get(LOST).status_code == 409
    assert james.get("/api/platform/two-factor").json() == {"available": False, "on": {}, "error": None}
    assert james.delete(f"/api/platform/users/{james.uid}/two-factor").status_code == 404


def test_nothing_changes_while_the_sign_in_service_is_away(codes, james, monkeypatch):  # noqa: F811
    from app.services import signin, two_factor
    ten = turn_on(james)
    monkeypatch.setattr(two_factor, "_ask", lambda *a: (_ for _ in ()).throw(signin.Unavailable()))
    assert james.get(PAGE).status_code == 503 and james.post(PAGE + "/off").status_code == 503
    assert james.get("/api/platform/two-factor").json()["error"]
    assert james.delete(f"/api/platform/users/{james.uid}/two-factor").status_code == 503
    from app.db import session_scope
    from app.tenant import unscoped
    with session_scope() as db, unscoped():
        assert two_factor.is_code(db, james.login, ten[0])
