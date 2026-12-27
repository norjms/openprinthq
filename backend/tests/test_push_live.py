"""The live print status on phones (services/push_live.py): who is told, when, and what."""
import json

import httpx
import pytest

from test_push import H, RELAY, _client, _key, _open, _person, _phone


def printing(name="H2D", **kw):
    return {"id": 1, "name": name, "state": "printing", "online": True, "busy": True, "progress": 42.4, "eta_minutes": 90,
            "job": "Gear housing", **kw}


IDLE = {"id": 2, "name": "MK4S", "state": "idle", "online": True, "busy": False, "job": None}


@pytest.fixture
def relay(monkeypatch):
    sent = []

    def post(url, json=None, timeout=None, **kw):
        sent.append(json)
        code = 410 if json["token"].startswith("gone") else 500 if json["token"].startswith("busy") else 200
        return httpx.Response(code, json={"ok": code == 200}, request=httpx.Request("POST", url))
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import PushDevice
    from app.services import push
    monkeypatch.setattr(push.httpx, "post", post)
    monkeypatch.setattr(push, "relay_status", lambda url, fresh=False: {"reachable": True})
    with session_scope() as db:
        set_setting(db, "push_relay_url", RELAY)
        set_setting(db, "push_mode", "on")
        for d in db.query(PushDevice).all():       # phones of other tests
            db.delete(d)
    yield sent
    with session_scope() as db:
        set_setting(db, "push_relay_url", None)
        set_setting(db, "push_mode", None)


def _send(printers):
    from app.db import session_scope
    from app.services import push_live
    with session_scope() as db:
        return push_live.send(db, printers)


def _add(c, raw, pub, token):
    r = c.post("/api/mobile/v1/push/devices", headers=H(raw), json={"platform": "fcm", "token": token, "public_key": pub})
    assert r.status_code == 200, r.text
    return r.json()


def test_told_when_something_changes_and_only_then(relay):
    raw = _key(_person()[0])
    c = _client()
    priv, pub = _phone()
    assert c.put("/api/mobile/v1/push/live", headers=H(raw), json={"on": True}).status_code == 409     # no notifications yet
    assert _add(c, raw, pub, "live" + "a" * 30)["devices"][0]["live"] is False
    assert _send([printing()]) == {"skipped": "no phone shows the live status"}
    st = c.put("/api/mobile/v1/push/live", headers=H(raw), json={"on": True}).json()
    assert st["devices"][0]["live"] is True

    assert _send([IDLE])["sent"] == 0                                   # nothing prints: nothing to say
    assert _send([printing(), IDLE])["sent"] == 1
    body = relay[-1]
    assert body["urgent"] is True and body["collapse"] and "Gear" not in json.dumps(body)
    m = _open(priv, body["sealed"])
    assert m["k"] == "live" and m["total"] == 1
    assert m["p"][0]["n"] == "H2D" and m["p"][0]["s"] == "printing" and m["p"][0]["p"] == 42 and m["p"][0]["j"] == "Gear housing"
    assert abs(m["p"][0]["e"] - m["ts"] - 5400) < 5

    assert _send([printing(progress=43, eta_minutes=88), IDLE])["sent"] == 0      # further along is no news
    assert _send([printing(state="pause"), IDLE])["sent"] == 1
    m = _open(priv, relay[-1]["sealed"])
    assert m["p"][0]["s"] == "paused" and "e" not in m["p"][0]
    assert _send([printing(state="pause", error="AMS A slot 1 ran out"), IDLE])["sent"] == 1
    assert _open(priv, relay[-1]["sealed"])["p"][0]["w"] == "AMS A slot 1 ran out"
    assert _send([IDLE])["sent"] == 1                                    # it ended: the status goes away
    assert _open(priv, relay[-1]["sealed"])["p"] == []

    assert c.put("/api/mobile/v1/push/live", headers=H(raw), json={"on": False}).json()["devices"][0]["live"] is False
    n = len(relay)
    _send([printing()])
    assert len(relay) == n


def test_a_phone_hears_only_of_its_persons_printers(relay):
    from app.db import session_scope
    from app.models import Membership
    uid, _ = _person("member")
    raw = _key(uid, ("read",))
    c = _client()
    priv, pub = _phone()
    _add(c, raw, pub, "mine" + "b" * 30)
    c.put("/api/mobile/v1/push/live", headers=H(raw), json={"on": True})
    with session_scope() as db:
        db.query(Membership).filter(Membership.user_id == uid).one().printers = ["2"]
    assert _send([printing()])["sent"] == 0
    assert _send([printing(), printing("MK4S", id=2, job="Bracket")])["sent"] == 1
    m = _open(priv, relay[-1]["sealed"])
    assert [r["n"] for r in m["p"]] == ["MK4S"] and m["total"] == 1


def test_failed_is_tried_again_and_gone_is_forgotten(relay):
    raw = _key(_person()[0])
    c = _client()
    _, pub = _phone()
    _add(c, raw, pub, "busy" + "c" * 30)
    c.put("/api/mobile/v1/push/live", headers=H(raw), json={"on": True})
    assert _send([printing()]) == {"sent": 0, "failed": 1}
    assert _send([printing()]) == {"sent": 0, "failed": 1}
    _add(c, raw, pub, "gone" + "d" * 30)                                  # the same phone with a new address
    _send([printing()])
    assert c.get("/api/mobile/v1/push/state", headers=H(raw)).json()["devices"] == []


def test_percent_is_by_layers_when_the_printer_counts_them():
    from app.services.push_live import status
    assert status([printing(layer=30, total_layers=120)], lambda x: None)[0]["p"] == 25
    assert status([printing(layer=0, total_layers=0, progress=1.0)], lambda x: None)[0]["p"] == 1


def test_a_big_farm_fits_one_message():
    from app.services import push
    from app.services.push_live import message, status
    rows = status([printing(f"Printer number {i} in the long back room", id=i, job="A print with quite a long name " * 3, eta_minutes=i)
                   for i in range(40)], lambda x: x["job"])
    m = message(rows)
    assert len(json.dumps(m, separators=(",", ":")).encode()) <= push.MAX_PLAIN
    assert m["total"] == 40 and len(m["p"]) > 10 and m["p"][0]["n"].startswith("Printer number 0")
    assert len(push.seal(_phone()[1], m)) < 3800
