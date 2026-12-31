"""Answering a notification: a paused print is an alert, and its buttons reach the print it was shown for and no other
(services/print_watch.py, services/push.py)."""
from contextlib import suppress
import secrets as _s

import pytest

from test_paused import FEED, PausedFake
from test_push import H, _client, _key, _open, _person, _phone
from test_push_live import relay  # noqa: F401


@pytest.fixture
def farm(monkeypatch):
    """The first printer of the pretend farm prints; the hub talks to it through its own client."""
    from test_openprinthq_alarms_controls import _client as farm_client

    from app import clients
    from app.db import session_scope
    from app.kv import set_setting
    from app.routers import mobile
    f = PausedFake(errors=[])
    f.now = f.status[f.pid]
    f.now.update(state="RUNNING", subtask_name="Gear housing")
    c = farm_client(f)
    monkeypatch.setattr(clients, "farm", lambda *a, **k: c)
    monkeypatch.setattr(mobile, "_farm", lambda: c)
    with session_scope() as db:
        set_setting(db, "farm_prints", {})
    yield f
    from app.models import PushDevice
    with session_scope() as db:
        set_setting(db, "farm_prints", None)
        for d in db.query(PushDevice).all():       # these phones are not for the other tests
            db.delete(d)


def look():
    from app.db import session_scope
    from app.services import print_watch
    with session_scope() as db:
        return print_watch.look(db)


def alerts(name):
    from app.db import session_scope
    from app.models import Alert
    with session_scope() as db:
        return [(a.state, a.title) for a in db.query(Alert).filter(Alert.ref == f"alert:paused:{name}").order_by(Alert.id)]


def deliver(f, kind="print_paused", title="H2D paused Gear housing", **kw):
    from app.db import session_scope
    from app.services import push
    with session_scope() as db:
        return push.deliver(db, {"kind": kind, "title": title, "message": "", "printer": f.name, "ref": "r", **kw})


def phone(c, raw):
    priv, pub = _phone()
    token = _s.token_hex(32)
    assert c.post("/api/mobile/v1/push/devices", headers=H(raw), json={"platform": "apns", "token": token, "public_key": pub}).status_code == 200
    return priv, token


def test_a_pause_is_an_alert_once_and_closes_when_the_print_goes_on(farm):
    before = len(alerts(farm.name))
    look()
    assert len(alerts(farm.name)) == before                  # it prints: nothing to say
    farm.now["state"] = "PAUSE"
    look()
    look()
    assert alerts(farm.name)[before:] == [("open", f"{farm.name} paused Gear housing")]
    farm.now["connected"] = False                            # out of reach is not going on
    look()
    assert alerts(farm.name)[-1][0] == "open"
    farm.now.update(connected=True, state="RUNNING")
    look()
    assert alerts(farm.name)[-1][0] == "resolved"


def test_a_printer_that_stood_still_before_the_hub_looked_is_no_news(farm):
    before = len(alerts(farm.name))
    farm.now["state"] = "PAUSE"
    look()
    assert len(alerts(farm.name)) == before


def test_buttons_go_only_to_people_who_may_press_them(farm, relay):  # noqa: F811
    c = _client()
    owner, viewer = _key(_person()[0]), _key(_person("viewer")[0])
    uid = _person()[0]
    reader = _key(uid, ("read",))                              # an owner's key that may only look
    got = {n: phone(c, raw) for n, raw in (("owner", owner), ("viewer", viewer), ("reader", reader))}
    look()
    farm.now["state"] = "PAUSE"
    look()
    deliver(farm)
    msgs = {n: _open(priv, next(b["sealed"] for b in relay if b["token"] == t)) for n, (priv, t) in got.items()}
    assert msgs["owner"]["do"] == ["resume", "stop"] and msgs["owner"]["j"] and msgs["owner"]["p"] == farm.name
    for n in ("viewer", "reader"):
        assert "do" not in msgs[n] and "j" not in msgs[n]
    assert all(m["n"] == f"{farm.name} paused its print" for m in msgs.values())      # for a locked phone
    assert all(b["urgent"] for b in relay)                                             # it waits for an answer
    r = c.post(f"/api/mobile/v1/printers/{farm.name}/answer", headers=H(viewer), json={"print": msgs["owner"]["j"], "do": "stop"})
    assert r.status_code == 403 and not farm.sent("print/")


def test_a_printer_that_is_not_theirs_sends_them_nothing(farm, relay):  # noqa: F811
    from app.db import session_scope
    from app.models import Membership
    c = _client()
    uid = _person("operator")[0]
    raw = _key(uid)
    _, token = phone(c, raw)
    with session_scope() as db:
        m = db.query(Membership).filter(Membership.user_id == uid).one()
        m.printers, m.perms = ["99999"], ["view", "farm_control"]
    look()
    with suppress(RuntimeError):         # it may have reached nobody at all
        deliver(farm)
    assert token not in [b["token"] for b in relay]
    assert c.post(f"/api/mobile/v1/printers/{farm.name}/answer", headers=H(raw), json={"print": "x", "do": "stop"}).status_code == 404


def test_the_buttons_do_what_they_say_to_that_print_only(farm, relay):  # noqa: F811
    c = _client()
    raw = _key(_person()[0])
    priv, token = phone(c, raw)
    look()
    deliver(farm, "print_started", "H2D started Gear housing")
    m = _open(priv, relay[-1]["sealed"])
    assert m["do"] == ["pause", "stop"]

    def press(do, print_=m["j"]):
        return c.post(f"/api/mobile/v1/printers/{farm.name}/answer", headers=H(raw), json={"print": print_, "do": do})
    assert press("cancel").status_code == 422
    assert press("pause").json()["did"] == "Paused" and len(farm.sent("print/pause")) == 1
    farm.now.update(state="PAUSE", hms_errors=[FEED])
    assert press("pause").json()["did"] == "Paused already" and len(farm.sent("print/pause")) == 1
    assert press("resume").json()["did"] == "Try again and go on"                      # the printer's own step for its error
    assert len(farm.sent("execute-action")) == 1 and not farm.sent("print/resume")
    farm.now.update(state="RUNNING", hms_errors=[])
    r = press("resume")
    assert r.status_code == 409 and "isn't paused" in r.json()["detail"]

    farm.now.update(state="FINISH")                             # that print ends, and the same file starts again
    r = press("stop")
    assert r.status_code == 409 and "isn't printing" in r.json()["detail"]
    farm.now.update(state="RUNNING")
    r = press("stop")
    assert r.status_code == 409 and "another print" in r.json()["detail"]
    assert not farm.sent("print/stop")
    deliver(farm, "alarm", "H2D: something")
    assert press("stop", _open(priv, relay[-1]["sealed"])["j"]).json()["did"] == "Stopped" and len(farm.sent("print/stop")) == 1


def test_an_alert_about_something_else_has_no_buttons_and_no_names(farm, relay):  # noqa: F811
    from app.db import session_scope
    from app.services import push
    c = _client()
    priv, token = phone(c, _key(_person()[0]))
    look()
    deliver(farm, "maintenance_due", "H2D: Rods")
    assert "do" not in _open(priv, relay[-1]["sealed"])
    with session_scope() as db:
        push.deliver(db, {"kind": "order_new", "title": "New order #1001", "message": "Ann Example"})
    m = _open(priv, relay[-1]["sealed"])
    assert m["n"] == "New paid order" and "p" not in m


def test_the_prints_name_travels_apart_from_the_title(farm, relay):  # noqa: F811
    c = _client()
    priv, _ = phone(c, _key(_person()[0]))
    deliver(farm, "print_done", "H2D finished Gear housing", job_name="Gear housing")
    m = _open(priv, relay[-1]["sealed"])
    assert m["t"] == "H2D finished Gear housing" and m["w"] == "Gear housing" and m["w"] not in m["n"] and "do" not in m
