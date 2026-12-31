"""Maintenance, sensors and power (OPHQ-361): a skipped task stays away until its interval is up again, a new hub gets the
farm's tasks by itself, hours count every print, and a sensor past its limit reaches the hub's alerts."""
import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

import pytest


def ago(**kw):
    return datetime.now(timezone.utc) - timedelta(**kw)


class Farm:
    """The farm's maintenance as the engine tells it."""
    label = "the farm"

    def __init__(self, rows=(), prints=None):
        self.rows, self.seen, self.done = list(rows), prints, []

    def maint_schedules(self):
        return self.rows

    def maint_complete(self, sid, by, notes="", minutes=None):
        self.done.append(sid)

    def maint_down(self):
        return []

    def prints(self, since=None):
        if self.seen is None:
            raise RuntimeError("the farm is not answering")
        return [x for x in self.seen if since is None or x["ended"] >= since - timedelta(days=1)]


def item(sid, hours=None, days=None, since=0.0, done=None, name="Clean the plate"):
    return {"id": sid, "printer_name": "Care1", "task_name": name, "interval_hours": hours, "interval_days": days, "enabled": 1,
            "hours_since_last": since, "status": "due", "last_completed_at": done.isoformat() if done else None}


@pytest.fixture
def care(env, monkeypatch):
    from app.db import session_scope
    from app.models import MaintPlan, MaintTask
    from app.services import maintenance

    def use(f):
        monkeypatch.setattr(maintenance, "_farm", lambda: f)
        monkeypatch.setattr(maintenance, "_farm_on", lambda: True)
        monkeypatch.setattr(maintenance, "_farm_printer_names", lambda: ["Care1"])
        return f

    def wipe():
        with session_scope() as db:
            for m in (MaintTask, MaintPlan):
                db.query(m).filter(m.printer_name == "Care1").delete()
    wipe()
    yield use
    wipe()


def client():
    from fastapi.testclient import TestClient
    from app.main import app
    return TestClient(app)


def check():
    from app.db import session_scope
    from app.services import maintenance
    with session_scope() as db:
        return maintenance.check_plans(db)["opened"]


def plan(c, title):
    return next(p for p in c.get("/api/maintenance").json()["plans"] if p["printer"] == "Care1" and p["title"] == title)


@pytest.mark.parametrize("way", ["page", "alert"])
def test_a_skipped_task_stays_away_until_its_interval_is_up_again(care, way):
    from app.db import session_scope
    from app.models import Alert, MaintPlan
    f = care(Farm([item(501, hours=25.0, since=26.0, done=ago(days=9)), item(502, days=30, since=5.0, done=ago(days=31), name="Oil the rails")]))
    c, opened = client(), check()
    assert len(opened) == 2
    for tid in opened:
        if way == "page":
            assert c.post(f"/api/maintenance/tasks/{tid}/dismiss").json()["state"] == "dismissed"
        else:
            with session_scope() as db:
                aid = db.query(Alert).filter_by(ref=f"alert:maint:{tid}", state="open").one().id
            r = c.post(f"/api/mobile/v1/alerts/{aid}/do/skip", json={"values": {}})
            assert r.status_code == 200 and r.json()["closed"], r.text
        with session_scope() as db:
            assert not db.query(Alert).filter_by(ref=f"alert:maint:{tid}", state="open").count()
    assert check() == [] and f.done == []                      # the farm isn't told that it was done
    p = plan(c, "Clean the plate")
    assert p["skipped_at"] and not p["due"] and p["hours_since"] == 26.0        # what was last done is still told
    f.rows[0]["hours_since_last"] = 50.9
    assert check() == []
    f.rows[0]["hours_since_last"] = 51.0                       # 25 print hours after it was skipped
    assert len(check()) == 1
    with session_scope() as db:
        q = db.query(MaintPlan).filter_by(farm_schedule_id=502).one()
        q.skipped_at = ago(days=30, minutes=1)
    assert len(check()) == 1
    f.rows[0].update(hours_since_last=0.0, last_completed_at=datetime.now(timezone.utc).isoformat())     # done in the farm
    check()
    assert plan(c, "Clean the plate")["skipped_at"] is None


def test_a_plan_of_your_own_counts_every_print_and_can_be_skipped(care):
    f = care(Farm(prints=[{"printer": "care1", "ended": ago(hours=2), "hours": 6.0}, {"printer": "Care1", "ended": ago(hours=9), "hours": 5.0},
                          {"printer": "Other", "ended": ago(hours=1), "hours": 90.0}, {"printer": "Care1", "ended": ago(days=3), "hours": 70.0}]))
    c = client()
    body = {"printer": "Care1", "title": "Oil the rods", "every_hours": 10, "last_done_at": ago(days=1).replace(tzinfo=None).isoformat()}
    r = c.post("/api/maintenance/plans", json=body).json()
    assert r["hours_since"] == 11.0 and r["due"]               # neither print came from the hub's queue
    m = c.get("/api/maintenance").json()
    assert m["hours"]["Care1"] == 81.0
    tid = next(t["id"] for t in m["open"] if t["printer"] == "Care1")
    c.post(f"/api/maintenance/tasks/{tid}/dismiss")
    assert check() == []
    f.seen.append({"printer": "Care1", "ended": datetime.now(timezone.utc) + timedelta(seconds=5), "hours": 9.5})
    assert check() == []
    f.seen.append({"printer": "Care1", "ended": datetime.now(timezone.utc) + timedelta(seconds=9), "hours": 0.6})
    tid, = check()
    c.post(f"/api/maintenance/tasks/{tid}/done", json={})
    f.seen = None                                              # the farm is away: the hub's own queue does, as before
    assert check() == [] and plan(c, "Oil the rods")["hours_since"] == 0


def test_a_print_that_was_on_counts_from_that_moment():
    from app.services import maintenance
    prints = [{"printer": "Care1", "ended": ago(hours=1), "hours": 20.0}]
    assert round(maintenance.print_hours(None, "Care1", ago(hours=5), prints), 1) == 4.0
    assert maintenance.print_hours(None, "Care1", None, prints) == 20.0


def test_a_task_never_done_comes_after_its_days(care):
    from app.db import session_scope
    from app.models import MaintPlan
    care(Farm([item(503, days=30, name="Grease the screws")]))
    assert check() == []
    with session_scope() as db:
        db.query(MaintPlan).filter_by(farm_schedule_id=503).one().created_at = ago(days=31)
    assert len(check()) == 1


def test_a_new_hub_gets_the_farms_tasks_by_itself(env, monkeypatch):
    """Without a plan the hourly check never ran, and only that check brings the plans in."""
    from app import tasks
    from app.db import session_scope
    from app.models import MaintPlan, Team
    with session_scope() as db:
        team = db.query(Team).order_by(Team.id).first()
        db.expunge(team)
        assert not db.query(MaintPlan).filter(MaintPlan.printer_name == "Care1").count()
    monkeypatch.setattr(tasks, "_farm", lambda t: True)
    assert tasks._has_maint(team) is True


def test_a_sensor_past_its_limit_is_an_alert(env):
    from app.clients.openprinthq_api import EVENT_FLAGS
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import Alert, Job
    from app.services import alert_inbox, farm, setup
    assert {"on_ha_sensor_alert", "on_location_ha_sensor_alert"} <= set(EVENT_FLAGS) and "sensor.alert" in setup.FARM_EVENTS
    with session_scope() as db:
        set_setting(db, "ophq_webhook_secret", "s3")
    c = client()
    for name, body in (("ha_sensor_alert", {"printer": "Care1", "sensor": "Enclosure", "state": "47 °C"}),
                       ("location_ha_sensor_alert", {"location": "Dry box 1", "sensor": "Humidity", "state": "41 %"})):
        raw = json.dumps({"title": "x", "message": "y", **body}).encode()
        sig = "sha256=" + hmac.new(b"s3", raw, hashlib.sha256).hexdigest()
        assert c.post("/hooks/openprinthq", content=raw, headers={"x-ophq-signature": sig, "x-ophq-event": name}).status_code == 200
    with session_scope() as db:
        jobs = [j for j in db.query(Job).filter_by(kind="farm.event").order_by(Job.id.desc()).limit(2)]
        for j in jobs:
            farm.ingest_event(db, j.payload["event"], j.payload["data"])
        rows = {a.title: a for a in db.query(Alert).filter_by(kind="sensor_alert", state="open")}
        assert set(rows) == {"Care1: Enclosure reads 47 °C", "Dry box 1: Humidity reads 41 %"}
        assert rows["Care1: Enclosure reads 47 °C"].subject["printer"] == "Care1"
        assert all(a.link.endswith("/settings?tab=sensors") and "/apps/farm" not in a.link for a in rows.values())
        assert "sensor_alert" in alert_inbox.kinds()
        for a in rows.values():
            db.delete(a)


def test_the_phone_says_it_means_it_when_it_cuts_the_power(env, monkeypatch):
    from app.routers import mobile_farm as mf
    sent = []
    monkeypatch.setattr(mf, "_live", lambda db, p, name: ({"id": 4, "name": name}, {}))
    monkeypatch.setattr(mf, "_power", lambda pr, s: {"id": 7, "name": "Plug", "can_switch": True, "warning": "It has a print on it."})
    monkeypatch.setattr(mf, "_e", lambda m, path, json=None, **k: sent.append(json))
    c = client()
    assert c.post("/api/mobile/v1/printers/Care1/power", json={"on": False}).status_code == 409 and not sent
    assert c.post("/api/mobile/v1/printers/Care1/power", json={"on": False, "confirm": True}).status_code == 200
    assert c.post("/api/mobile/v1/printers/Care1/power", json={"on": True}).status_code == 200
    assert sent == [{"action": "off", "force": True}, {"action": "on"}]


def test_what_was_connected_a_moment_ago_does_not_wait_out_the_whole_hour(env, monkeypatch):
    from app import jobs
    t, on, queued = [1_000_000.0], [False], []
    monkeypatch.setattr(jobs, "PERIODIC", [("care.hourly", 3600, lambda team: on[0])])
    monkeypatch.setattr(jobs.time, "time", lambda: t[0])
    monkeypatch.setattr(jobs, "enqueue", lambda db, kind, **k: queued.append(t[0]))
    last = {}
    jobs.schedule_periodic(last)
    on[0] = True
    t[0] += 299
    jobs.schedule_periodic(last)
    assert not queued
    t[0] += 2
    jobs.schedule_periodic(last)
    assert len(set(queued)) == 1
    t[0] += 3500
    jobs.schedule_periodic(last)
    assert len(set(queued)) == 1
