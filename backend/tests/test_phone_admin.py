"""The hub's admin pages on an iPad: closed to its key until its person types their password (services/phone_admin.py)."""
import re

import pytest

from tests.test_signin import client, james, openid, person, service  # noqa: F401  (fixtures)
from tests.test_teams import session_cookie

W = "/api/mobile/v1/web"


@pytest.fixture()
def ipad(james):  # noqa: F811
    """James's iPad: a view-only key, tied to that device."""
    raw = james.post("/api/mobile/v1/keys", json={"name": "James's iPad", "scopes": ["view"]}).json()["key"]
    c = client()
    c.headers.update({"Authorization": f"Bearer {raw}", "X-Hub-Instance": "ipad-1"})
    assert c.get("/api/mobile/v1/me").status_code == 200
    c.raw = raw
    return c


@pytest.fixture(autouse=True)
def tied(monkeypatch, service):  # noqa: F811
    """Every key ties itself to the first app that uses it, as a paired phone's does."""
    from app.models import ApiKey
    from app.routers import mobile
    make = mobile.new_api_key

    def bound(db, *a, **k):
        raw = make(db, *a, **k)
        db.flush()
        db.query(ApiKey).filter(ApiKey.prefix == raw.split("_")[1]).update({"bind_instance": True})
        return raw
    monkeypatch.setattr(mobile, "new_api_key", bound)


def _code(ipad):
    url = ipad.post("/api/mobile/v1/admin").json()["url"]
    return re.fullmatch(r"https://hub\.test/phone-admin\?code=([\w-]+)", url)[1]


def _open(ipad, browser):
    code = _code(ipad)
    page = browser.get("/phone-admin", params={"code": code})
    assert page.status_code == 200 and "James&#x27;s iPad" in page.text
    return code, browser.post("/phone-admin", data={"code": code})


def test_closed_until_the_password_then_open_for_one_device(service, james, ipad):  # noqa: F811
    for path in ("/team", "/connections", "/settings", "/platform/users", "/mobile/v1/keys"):
        r = ipad.get(W + path)
        assert r.status_code == 403 and r.headers["admin-closed"] == "1", path
    assert "admin" in ipad.get("/api/mobile/v1/me").json()["features"]
    code, done = _open(ipad, james)
    assert done.status_code == 200 and "openprinthq://admin" in done.text
    assert 590 < ipad.get("/api/mobile/v1/admin").json()["open_for"] <= 600
    for path in ("/team", "/connections", "/settings", "/platform/users", "/mobile/v1/keys"):
        assert ipad.get(W + path).status_code == 200, path
    # The key itself is still a view-only key.
    assert ipad.get("/api/connections").status_code == 403
    assert ipad.get("/api/mobile/v1/me").json()["perms"] == ["view"]
    # The code worked once.
    assert "already used" in james.post("/phone-admin", data={"code": code}).text
    # Another device with the same person's key gets nothing.
    other = client()
    other.headers.update({"Authorization": f"Bearer {ipad.raw}", "X-Hub-Instance": "somewhere-else"})
    assert other.get(W + "/team").status_code == 401
    ipad.delete("/api/mobile/v1/admin")
    assert ipad.get(W + "/team").status_code == 403


def test_it_closes_by_itself(service, james, ipad, monkeypatch):  # noqa: F811
    from datetime import timedelta
    from app.services import phone_admin
    _open(ipad, james)
    now = phone_admin._now
    monkeypatch.setattr(phone_admin, "_now", lambda: now() + timedelta(minutes=10, seconds=1))
    assert ipad.get(W + "/team").status_code == 403


def test_an_old_sign_in_is_sent_to_type_the_password(service, james, ipad):  # noqa: F811
    code = _code(ipad)
    service.now += 11 * 60
    for r in (james.get("/phone-admin", params={"code": code}), james.post("/phone-admin", data={"code": code})):
        assert r.status_code == 303 and r.headers["location"] == f"/auth/login?again=1&next=%2Fphone-admin%3Fcode%3D{code}"
    assert client().get("/phone-admin", params={"code": code}).status_code == 303
    assert ipad.get(W + "/team").status_code == 403
    service.sessions["cookie-1"]["since"] = service.now
    assert james.post("/phone-admin", data={"code": code}).status_code == 200
    assert ipad.get(W + "/team").status_code == 200


def test_someone_else_cannot_open_it(service, james, ipad):  # noqa: F811
    name = f"other-{james.uid}"
    uid = person(name)
    service.sign_in("cookie-2", name)
    c = client()
    c.cookies.set("ahub", session_cookie({"uid": uid, "login": name}))
    c.cookies.set("artisanhub_session", "cookie-2")
    code = _code(ipad)
    assert "someone else" in c.post("/phone-admin", data={"code": code}).text
    assert ipad.get(W + "/team").status_code == 403


def test_the_person_can_do_no_more_than_on_the_web(service, james, ipad):  # noqa: F811
    from app.db import session_scope
    from app.models import Membership, User
    from app.tenant import bind_session
    _open(ipad, james)
    with session_scope() as db:
        bind_session(db, None, True)
        db.query(Membership).filter_by(user_id=james.uid).update({"role": "viewer"})
        db.get(User, james.uid).platform_admin = False
    assert ipad.get(W + "/connections").status_code == 403
    assert ipad.get(W + "/platform/users").status_code == 403


def test_what_stays_on_the_web(service, james, ipad):  # noqa: F811
    _open(ipad, james)
    for path in ("/team/leave", "/makerworld/login", "/sources/cults3d/login", "/mobile/v1/relay/openprinthq/x", "/team/../jobs", "/account/password"):
        assert ipad.post(W + path).status_code in (404, 405), path


def test_a_code_nobody_made(service, james):  # noqa: F811
    assert "too old" in james.get("/phone-admin", params={"code": "x" * 40}).text
    assert "too old" in james.get("/phone-admin").text
