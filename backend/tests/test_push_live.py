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
    monkeypatch.setattr(push, "relay_status", lambda url, fresh=False: {"reachable": True, "features": ["live", "badge", "car"]})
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


# ---------------------------------------------------------------- an iPhone's Live Activity

START, FIRST, SECOND = "ab" * 60, "cd" * 80, "ef" * 80


def _iphone(c, raw, pub, token):
    r = c.post("/api/mobile/v1/push/devices", headers=H(raw), json={"platform": "apns", "token": token, "public_key": pub})
    assert r.status_code == 200, r.text


def _put(c, raw, **kw):
    r = c.put("/api/mobile/v1/push/live", headers=H(raw), json=kw)
    assert r.status_code == 200, r.text


def test_an_iphone_starts_changes_and_ends_its_live_activity(relay):
    raw = _key(_person()[0])
    c = _client()
    priv, pub = _phone()
    _iphone(c, raw, pub, "0a" * 32)
    _put(c, raw, on=True, start=START)
    assert _send([IDLE])["sent"] == 0 and not relay
    assert _send([printing()])["sent"] == 1
    b = relay[-1]
    assert b["token"] == START and b["live"]["event"] == "start" and b["urgent"] and "Gear" not in json.dumps(b)
    assert _open(priv, b["sealed"])["p"][0]["j"] == "Gear housing"
    assert _send([printing(progress=50)])["sent"] == 0                       # its address is not here yet: no second one
    _put(c, raw, on=True, update=FIRST)
    assert _send([printing()])["sent"] == 1
    assert relay[-1]["token"] == FIRST and relay[-1]["live"]["event"] == "update"
    assert _send([printing(progress=60, eta_minutes=88)])["sent"] == 0
    assert _send([printing(progress=60, eta_minutes=120)])["sent"] == 1       # the end moved by half an hour
    assert relay[-1]["urgent"] is False
    assert _send([printing(state="pause")])["sent"] == 1 and relay[-1]["urgent"] is True
    assert _send([IDLE])["sent"] == 1
    assert relay[-1]["live"]["event"] == "end" and _open(priv, relay[-1]["sealed"])["p"] == []
    n = len(relay)
    assert _send([IDLE])["sent"] == 0 and len(relay) == n
    assert _send([printing()])["sent"] == 1 and relay[-1]["live"]["event"] == "start"    # the next print starts another


def test_a_live_activity_taken_away_comes_back_with_the_next_print(relay):
    raw = _key(_person()[0])
    c = _client()
    _, pub = _phone()
    _iphone(c, raw, pub, "0b" * 32)
    _put(c, raw, on=True, start=START, update=FIRST)
    assert _send([printing()])["sent"] == 1
    _put(c, raw, on=True, update="")
    assert _send([printing(state="pause")])["sent"] == 0
    assert _send([printing(job="Another thing")])["sent"] == 1
    assert relay[-1]["token"] == START
    _put(c, raw, on=True, update=SECOND)
    _put(c, raw, on=False)
    n = len(relay)
    _send([printing(job="Third")])
    assert len(relay) == n


def test_a_live_activity_is_begun_again_before_apple_ends_it(relay, monkeypatch):
    from app.services import push_live
    raw = _key(_person()[0])
    c = _client()
    _, pub = _phone()
    _iphone(c, raw, pub, "0c" * 32)
    _put(c, raw, on=True, start=START, update=FIRST)
    now_ = push_live.time.time()
    assert _send([printing()])["sent"] == 1
    monkeypatch.setattr(push_live.time, "time", lambda: now_ + 8 * 3600)
    assert _send([printing()])["sent"] == 1
    assert [(b["token"], b["live"]["event"]) for b in relay[-2:]] == [(FIRST, "end"), (START, "start")]


def test_an_older_relay_gets_no_live_activity(relay, monkeypatch):
    from app.services import push
    monkeypatch.setattr(push, "relay_status", lambda url, fresh=False: {"reachable": True})
    raw = _key(_person()[0])
    c = _client()
    _, pub = _phone()
    _iphone(c, raw, pub, "0d" * 32)
    _put(c, raw, on=True, start=START)
    assert _send([printing()])["sent"] == 0 and not relay
    assert c.put("/api/mobile/v1/push/live", headers=H(raw), json={"on": True, "start": "no address"}).status_code == 422


# ---------------------------------------------------------------- an alert on a car's screen

def _car(c, raw, monkeypatch, printers, **kw):
    from app.services import push_live
    monkeypatch.setattr(push_live, "_farm", lambda db: printers)
    return c.post("/api/mobile/v1/push/car", headers=H(raw), json={"text": "H2D finished a print", **kw})


def test_an_alert_comes_up_on_the_cars_screen_and_goes_again(relay, monkeypatch):
    from app.services import push_live
    raw = _key(_person()[0])
    c = _client()
    priv, pub = _phone()
    assert _car(c, raw, monkeypatch, []).status_code == 409                   # no notifications on this phone
    _iphone(c, raw, pub, "0f" * 32)
    assert _car(c, raw, monkeypatch, []).json()["ok"] is False and not relay  # the live status is off
    _put(c, raw, on=True)
    assert _car(c, raw, monkeypatch, []).json()["ok"] is False and not relay  # the phone has not said where it is
    _put(c, raw, on=True, start=START, update=FIRST)
    assert _send([printing()])["sent"] == 1

    now_ = push_live.time.time()
    monkeypatch.setattr(push_live.time, "time", lambda: now_)
    r = _car(c, raw, monkeypatch, [printing(), IDLE], bad=True, sound="0123456789abcdef")
    assert r.json() == {"ok": True, "detail": "sent"}
    b = relay[-1]
    assert b["token"] == FIRST and b["urgent"] and "H2D" not in json.dumps(b) and "finished" not in json.dumps(b)
    assert b["live"]["event"] == "update" and b["live"]["alert"] is True and b["live"]["sound"] == "0123456789abcdef.caf"
    m = _open(priv, b["sealed"])
    assert m["c"] == {"t": "H2D finished a print", "bad": True} and [x["n"] for x in m["p"]] == ["H2D"]

    assert _send([printing(state="pause")])["sent"] == 0                      # it may be read first
    monkeypatch.setattr(push_live.time, "time", lambda: now_ + 60)
    assert _send([printing()])["sent"] == 1                                   # then the prints are back, without a sound
    m = _open(priv, relay[-1]["sealed"])
    assert "c" not in m and m["p"] and relay[-1]["urgent"] is False and "alert" not in relay[-1]["live"]
    assert _send([printing()])["sent"] == 0


def test_an_alert_starts_one_when_nothing_prints_and_it_ends_again(relay, monkeypatch):
    from app.services import push_live
    raw = _key(_person()[0])
    c = _client()
    priv, pub = _phone()
    _iphone(c, raw, pub, "1a" * 32)
    _put(c, raw, on=True, start=START)
    now_ = push_live.time.time()
    monkeypatch.setattr(push_live.time, "time", lambda: now_)
    assert _car(c, raw, monkeypatch, [IDLE]).json()["ok"] is True
    assert relay[-1]["token"] == START and relay[-1]["live"]["event"] == "start" and relay[-1]["live"]["sound"] is None
    assert _open(priv, relay[-1]["sealed"])["p"] == []
    _put(c, raw, on=True, update=SECOND)
    monkeypatch.setattr(push_live.time, "time", lambda: now_ + 60)
    assert _send([IDLE])["sent"] == 1
    assert relay[-1]["token"] == SECOND and relay[-1]["live"]["event"] == "end"
    n = len(relay)
    assert _send([IDLE])["sent"] == 0 and len(relay) == n
    assert _send([printing()])["sent"] == 1 and relay[-1]["live"]["event"] == "start"     # the next print starts another


def test_an_alert_for_a_car_goes_out_without_the_farm_and_not_through_an_older_relay(relay, monkeypatch):
    from app.services import push, push_live
    raw = _key(_person()[0])
    c = _client()
    _, pub = _phone()
    _iphone(c, raw, pub, "1b" * 32)
    _put(c, raw, on=True, start=START, update=FIRST)

    def away(db):
        raise RuntimeError("the farm is away")
    monkeypatch.setattr(push_live, "_farm", away)
    assert c.post("/api/mobile/v1/push/car", headers=H(raw), json={"text": "H2D went offline"}).json()["ok"] is True
    for wrong in ({"text": ""}, {"text": "x" * 161}, {"text": "x", "sound": "H2D finished"}):
        assert c.post("/api/mobile/v1/push/car", headers=H(raw), json=wrong).status_code == 422
    monkeypatch.setattr(push, "relay_status", lambda url, fresh=False: {"reachable": True, "features": ["live", "badge"]})
    n = len(relay)
    assert c.post("/api/mobile/v1/push/car", headers=H(raw), json={"text": "x"}).json()["ok"] is False and len(relay) == n


# ---------------------------------------------------------------- an Apple TV's number

def test_an_apple_tv_gets_the_number_of_open_alerts_and_nothing_else(relay):
    from app.db import session_scope
    from app.models import Alert, ApiKey, PushDevice
    from app.services import alert_inbox, push, push_badge
    raw = _key(_person()[0])
    c = _client()
    r = c.post("/api/mobile/v1/push/devices", headers=H(raw), json={"platform": "apns", "token": "0e" * 32, "tv": True})
    assert r.status_code == 200 and r.json()["devices"][0]["tv"] is True, r.text
    assert r.json()["choice"] is None                                         # a TV doesn't choose for the person's phones
    r = c.put("/api/mobile/v1/push/choice", headers=H(raw), json={"choice": "off"})
    assert [d["tv"] for d in r.json()["devices"]] == [True]                   # and alerts by email leave the TV its number
    assert c.post("/api/mobile/v1/push/devices", headers=H(raw), json={"platform": "fcm", "token": "x" * 40, "tv": True}).status_code == 422
    assert c.post("/api/mobile/v1/push/devices", headers=H(raw), json={"platform": "apns", "token": "0f" * 32}).status_code == 422
    with session_scope() as db:
        for a in db.query(Alert).filter(Alert.state == "open"):
            alert_inbox.close(db, a, "resolved")
    with session_scope() as db:
        push_badge.send(db)
    assert relay[-1]["badge"] == 0 and not relay[-1]["sealed"]
    with session_scope() as db:
        alert_inbox.record(db, "print_failed", "H2D failed", "", None, "tv-1", {"printer": "H2D"}, True)
        alert_inbox.record(db, "print_started", "H2D started", "", None, "tv-2", {"printer": "H2D"}, False)
    n = len(relay)
    for _ in range(2):
        with session_scope() as db:
            push_badge.send(db)
    assert [b["badge"] for b in relay[n:]] == [1]
    with session_scope() as db, pytest.raises(RuntimeError):                 # and nobody here has one, or mail
        push.deliver(db, {"kind": "print_failed", "title": "H2D failed", "message": "", "ref": "tv-1"})
    assert len(relay) == n + 1                                               # the alert itself is for phones
    with session_scope() as db:
        alert_inbox.resolve_prefix(db, "tv-", "test")
    with session_scope() as db:
        push_badge.send(db)
    assert relay[-1]["badge"] == 0
    with session_scope() as db:                                              # Devices, Disconnect
        db.query(ApiKey).filter(ApiKey.prefix == raw.split("_")[1]).one().revoked = True
    with session_scope() as db:
        alert_inbox.record(db, "print_failed", "H2D failed", "", None, "tv-3", {"printer": "H2D"}, True)
    n = len(relay)
    with session_scope() as db:
        push_badge.send(db)
    assert len(relay) == n
    with session_scope() as db:
        alert_inbox.resolve_prefix(db, "tv-", "test")
        assert db.query(PushDevice).filter(PushDevice.tv.is_(True)).count() == 0
