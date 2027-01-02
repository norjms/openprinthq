"""What the hub makes of a print started at the printer: the plate was cleared, alarms that are over close, and a slot
without a spool is said while the print still runs (services/print_watch.py, services/no_spool.py)."""
import hashlib
import hmac
import json
from datetime import timedelta

import httpx
import pytest
from test_alerts_reach import _checks, _ended, db, farm_fake  # noqa: F401
from test_openprinthq_driver import API
from test_push_answer import farm  # noqa: F401


@pytest.fixture
def clock(monkeypatch):
    from app.services import print_watch
    real = print_watch.now
    return lambda seconds: monkeypatch.setattr(print_watch, "now", lambda: real() + timedelta(seconds=seconds))


BUSY = {"name": "Again1", "online": True, "busy": True, "state": "RUNNING", "job": "Coin jig"}


def test_print_again_within_moments_shows_the_plate_was_cleared(db, farm_fake, clock):  # noqa: F811
    from app.kv import set_setting, setting
    from app.services import print_watch
    set_setting(db, "farm_prints", {})
    first = print_watch.see(db, [BUSY])["Again1"]
    print_watch.over(db, "Again1")                 # the farm says it ended ...
    clock(5)
    second = print_watch.see(db, [BUSY])["Again1"]     # ... and it prints again before the hub saw it stand still
    assert second["since"] != first["since"] and print_watch.code("Again1", first) != print_watch.code("Again1", second)
    _ended(db, "Again1", "Coin jig")               # what the farm tells of the first one comes later
    clock(30)
    print_watch.see(db, [BUSY])
    assert _checks(db, "Again1")[0].state == "waiting"     # this could still be the print that ended
    clock(60)
    print_watch.see(db, [BUSY])
    assert [c.state for c in _checks(db, "Again1")] == ["skipped"]
    assert setting(db, "farm_prints")["Again1"]["since"] == second["since"]
    set_setting(db, "farm_prints", None)


def test_the_check_of_the_print_itself_stays(db, farm_fake, clock):  # noqa: F811
    from app.kv import set_setting
    from app.services import print_watch
    set_setting(db, "farm_prints", {})
    print_watch.see(db, [{**BUSY, "name": "Again2"}])
    clock(600)
    print_watch.see(db, [{**BUSY, "name": "Again2"}])
    print_watch.over(db, "Again2")
    _ended(db, "Again2", "Coin jig")
    print_watch.see(db, [{**BUSY, "name": "Again2", "busy": False, "state": "FINISH"}])
    assert [c.state for c in _checks(db, "Again2")] == ["waiting"]
    set_setting(db, "farm_prints", None)


def _look():
    from app.db import session_scope
    from app.services import print_watch
    with session_scope() as s:
        return print_watch.look(s)


def _states(ref):
    from app.db import session_scope
    from app.models import Alert
    with session_scope() as s:
        return [a.state for a in s.query(Alert).filter(Alert.ref == ref).order_by(Alert.id)]


@pytest.fixture
def clean():
    yield
    from app.db import session_scope
    from app.models import Alert
    with session_scope() as s:
        s.query(Alert).filter(Alert.kind.in_(("alarm", "spool_missing"))).delete()


def test_an_alarm_the_printer_no_longer_reports_closes(farm, clean, clock):  # noqa: F811
    from app.db import session_scope
    from app.services.alerts import notify
    ref = f"alert:alarm:{farm.name}:07028028"
    with session_scope() as s:
        notify(s, "alarm", "runout", "", ref=ref, subject={"printer": farm.name, "code": "0702_8028"})
    farm.alarm_rows = []
    _look()
    assert _states(ref) == ["open"]                # the farm's list may be a moment behind
    clock(180)
    row = {"id": 9, "printer_id": farm.pid, "source": "bambu", "code": "0702-8028", "severity": "serious", "message": "x", "active": True}
    farm.alarm_rows = [row]
    _look()
    assert _states(ref) == ["open"]
    farm.now["connected"] = False                  # out of reach says nothing
    farm.alarm_rows = []
    _look()
    assert _states(ref) == ["open"]
    farm.now["connected"] = True
    farm.alarm_rows = [{**row, "code": "0300_4000"}]   # another one is no reason to keep it
    assert _look()["alarms_over"] == 1
    assert _states(ref) == ["resolved"]


def test_an_alarm_the_list_had_closes_as_soon_as_it_is_gone_from_it(farm, clean):  # noqa: F811
    from app.db import session_scope
    from app.services.alerts import notify
    ref = f"alert:alarm:{farm.name}:07028028"
    with session_scope() as s:
        notify(s, "alarm", "runout", "", ref=ref, subject={"printer": farm.name, "code": "0702_8028", "alarm_code": "0702200000020001"})
    row = {"id": 9, "printer_id": farm.pid, "source": "bambu", "code": "0702_8028", "full_code": "0702200000020001", "severity": "serious", "message": "x", "active": True}
    farm.alarm_rows = [row]
    _look()
    assert _states(ref) == ["open"]
    farm.alarm_rows = []
    assert _look()["alarms_over"] == 1
    assert _states(ref) == ["resolved"]


def test_a_farm_without_a_list_of_alarms_closes_none(farm, clean, clock):  # noqa: F811
    from app.db import session_scope
    from app.services.alerts import notify
    with session_scope() as s:
        notify(s, "alarm", "runout", "", ref="alert:alarm:x", subject={"printer": farm.name})
    farm.has_alarms = False
    clock(180)
    _look()
    assert _states("alert:alarm:x") == ["open"]


@pytest.fixture
def spools(farm, clean, monkeypatch):  # noqa: F811
    """The farm's spools: which slot of which printer has one."""
    farm.assigned = [{"printer_id": 999, "ams_id": 0, "tray_id": 0, "spoolman_spool_id": 4}, {"printer_id": 3, "ams_id": 255, "tray_id": 0, "spoolman_spool_id": 5}]
    real = farm.handler

    def handler(request):
        if request.url.path == f"{API}/spoolman/inventory/slot-assignments/all":
            return httpx.Response(200, json=farm.assigned)
        return real(request)
    from app import clients
    from app.services import farm as farm_service
    c = clients.farm()
    c.client = httpx.Client(base_url="https://ophq.example", transport=httpx.MockTransport(handler), headers=c.client.headers)
    monkeypatch.setattr(farm_service, "_client", lambda: c)
    yield farm


def _no_spool(f, **data):
    from app.db import session_scope
    from app.models import Alert
    from app.services import farm as farm_service
    with session_scope() as s:
        out = farm_service.ingest_event(s, "print.no_spool", {"printer_name": f.name, "missing_slots": "Ext-3", "missing_slot_keys": "255:8", **data})
    with session_scope() as s:
        a = s.query(Alert).filter(Alert.ref == f"alert:nospool:{f.name}").order_by(Alert.id.desc()).first()
        return out["alert"], a and (a.state, a.title, a.message)


def test_a_slot_without_a_spool_is_said_until_one_is_set(spools):
    alert, (state, title, text) = _no_spool(spools)
    assert alert and state == "open" and title == f"{spools.name} prints from Ext-3 and no spool is set there"
    assert "before the print ends" in text
    _look()
    assert _no_spool(spools)[1][0] == "open"
    spools.assigned.append({"printer_id": spools.pid, "ams_id": 255, "tray_id": 8, "spoolman_spool_id": 6})
    assert _look()["spools_set"] == 1
    assert _states(f"alert:nospool:{spools.name}") == ["resolved"]
    assert _no_spool(spools)[0] is False           # set between the farm's look and its message


def test_at_the_end_it_says_what_was_not_counted(spools):
    from app.db import session_scope
    from app.services import print_watch
    _no_spool(spools)
    with session_scope() as s:
        print_watch.over(s, spools.name)
    assert _states(f"alert:nospool:{spools.name}") == ["resolved"]
    alert, (state, title, _) = _no_spool(spools, print_over=True)
    assert alert and (state, title) == ("open", f"{spools.name}: a print's filament was not counted")
    with session_scope() as s:
        print_watch.over(s, spools.name)           # the two messages can come in either order
    assert _states(f"alert:nospool:{spools.name}")[-1] == "open"


def test_a_printer_without_named_slots(spools):
    alert, (_, title, _) = _no_spool(spools, missing_slots="Toolheads", missing_slot_keys=None)
    assert alert and "prints from its toolheads" in title
    spools.assigned.append({"printer_id": spools.pid, "ams_id": 255, "tray_id": 2, "spoolman_spool_id": 6})
    assert _look()["spools_set"] == 1


def test_a_farm_that_sets_no_spools_is_left_in_peace(spools):
    spools.assigned = []
    assert _no_spool(spools) == (False, None)


def test_the_farms_messages_reach_it(env):
    from fastapi.testclient import TestClient

    from app.clients.openprinthq_api import EVENT_FLAGS
    from app.db import session_scope
    from app.kv import set_setting, setting
    from app.main import app
    from app.models import Job
    from app.services.setup import FARM_EVENTS
    assert "on_print_missing_spool_assignment" in EVENT_FLAGS and "print.no_spool" in FARM_EVENTS
    with session_scope() as s:
        set_setting(s, "ophq_webhook_secret", "s3")
        set_setting(s, "farm_prints", {"Hook2": {"job": "lid", "since": "2026-12-31T05:00:00+00:00", "paused": False}})

    def post(body):
        raw = json.dumps(body).encode()
        sign = "sha256=" + hmac.new(b"s3", raw, hashlib.sha256).hexdigest()
        assert TestClient(app).post("/hooks/openprinthq", content=raw, headers={"x-ophq-signature": sign}).status_code == 200
    post({"event": "print_missing_spool_assignment", "printer": "Hook2", "missing_slots": "A2", "missing_slot_keys": "0:1", "print_over": False})
    with session_scope() as s:
        j = s.query(Job).filter_by(kind="farm.event").order_by(Job.id.desc()).first()
        assert j.payload["event"] == "print.no_spool"
        assert (j.payload["data"]["printer_name"], j.payload["data"]["missing_slot_keys"]) == ("Hook2", "0:1")
        assert "Hook2" in setting(s, "farm_prints")
    post({"event": "print_complete", "printer": "Hook2", "filename": "lid", "timestamp": "2026-12-31T06:00:00+00:00"})
    with session_scope() as s:
        assert "Hook2" not in setting(s, "farm_prints")
        set_setting(s, "farm_prints", None)
