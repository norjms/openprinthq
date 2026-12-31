"""Alerts reach people (OPHQ-360): prints that were no job of the queue, plate checks turned off, each person's choice
for email too, a hub without a mail server, quiet hours in the hub's own time zone, and a test that says how each way went."""
import json
from datetime import timedelta

import pytest
from test_farm import FakeFarm, _priv


@pytest.fixture
def farm_fake(monkeypatch):
    from app.services import alerts, farm
    fake = FakeFarm()
    monkeypatch.setattr(farm, "_client", lambda: fake)
    fake.told = []
    monkeypatch.setattr(alerts, "configured", lambda: ["push"])
    real = alerts.notify
    monkeypatch.setattr(alerts, "notify", lambda db, kind, title, message, **kw: fake.told.append((kind, title, message, kw)) or real(db, kind, title, message, **kw))
    return fake


@pytest.fixture
def db(env):
    from app.db import session_scope
    with session_scope() as s:
        yield s
        s.rollback()       # the other tests count what is there


def _ended(db, printer, name="cube.3mf", outcome="completed", at=None):
    from app.models import now
    from app.services import farm
    return farm.other_print(db, outcome, {"printer_name": printer, "job_name": name, "timestamp": (at or now()).isoformat()})


def _checks(db, printer):
    from app.models import PlateCheck
    return db.query(PlateCheck).filter_by(printer_name=printer).order_by(PlateCheck.id).all()


def test_a_print_from_a_slicer_is_told_with_its_picture(db, farm_fake):
    from app.models import now
    from app.services import farm
    out = _ended(db, "Slicer1")
    c = _checks(db, "Slicer1")[0]
    assert out["check"] == c.id and (c.farm_job_id, c.job_name, c.job_outcome) == (None, "cube.3mf", "completed")
    farm.check_opened(db, c.id)
    kind, title, _, kw = farm_fake.told[-1]
    assert (kind, title) == ("print_done", "Slicer1 finished cube.3mf") and kw["photo"] == c.photo
    # The next one there shows that somebody cleared the plate; a failed one is urgent news.
    _ended(db, "Slicer1", "ring.3mf", "failed", at=now() + timedelta(hours=1))
    first, second = _checks(db, "Slicer1")
    farm.check_opened(db, second.id)
    assert first.state == "skipped" and second.state == "waiting" and farm_fake.told[-1][0] == "print_failed"


def test_a_job_of_the_queue_is_told_once(db, farm_fake):
    from app.models import now
    t = now()
    farm_fake.done = [_priv(77001, "completed", "Queue1", started_at=(t - timedelta(hours=1)).isoformat(), completed_at=t.isoformat())]
    assert "77001" in _ended(db, "Queue1", at=t)["skipped"]
    assert [c.external_job_id for c in _checks(db, "Queue1")] == ["77001"]
    # Its row may still say printing when the message comes.
    farm_fake.done, farm_fake.active = [], [_priv(77002, "printing", "Queue2", started_at=(t - timedelta(hours=1)).isoformat())]
    assert "77002" in _ended(db, "Queue2", at=t)["skipped"] and not _checks(db, "Queue2")
    # A job that started after the print from the slicer ended is another one.
    farm_fake.active = [_priv(77003, "printing", "Queue3", started_at=t.isoformat())]
    assert _ended(db, "Queue3", at=t - timedelta(minutes=5))["alert"]


def test_plate_checks_off_does_not_silence_the_alert(db, farm_fake):
    import app.tasks  # noqa: F401 - the handlers
    from app.jobs import HANDLERS
    from app.kv import set_setting
    from app.models import Alert, Job
    from app.services import print_watch
    set_setting(db, "plate_checks", False)
    try:
        _ended(db, "NoCheck", outcome="failed")
        assert not _checks(db, "NoCheck")
        j = db.query(Job).filter_by(kind="farm.print_over").order_by(Job.id.desc()).first()
        assert HANDLERS["farm.print_over"](db, j)["photo"]
        a = db.query(Alert).filter(Alert.ref.startswith("alert:over:NoCheck:")).one()
        assert (a.kind, a.state) == ("print_failed", "open")
        print_watch.see(db, [{"name": "NoCheck", "online": True, "busy": True, "state": "RUNNING", "job": "next"}])
        assert a.state == "resolved"
    finally:
        set_setting(db, "plate_checks", True)
        set_setting(db, "farm_prints", None)


def test_the_webhook_starts_both(env):
    import hashlib
    import hmac
    from fastapi.testclient import TestClient
    from app.db import session_scope
    from app.kv import set_setting
    from app.main import app
    from app.models import Job
    with session_scope() as db:
        set_setting(db, "ophq_webhook_secret", "s3")
    body = json.dumps({"event": "print_stopped", "printer": "Hook1", "filename": "lid", "timestamp": "2026-12-31T05:00:00+00:00"}).encode()
    r = TestClient(app).post("/hooks/openprinthq", content=body,
                             headers={"x-ophq-signature": "sha256=" + hmac.new(b"s3", body, hashlib.sha256).hexdigest()})
    assert r.status_code == 200
    with session_scope() as db:
        j = db.query(Job).filter_by(kind="farm.print_ended").order_by(Job.id.desc()).first()
        assert j.payload["outcome"] == "cancelled" and j.payload["data"]["printer_name"] == "Hook1"


def test_a_printer_that_drops_out_of_any_print_is_told(db, farm_fake):
    from app.kv import set_setting
    from app.services import farm
    farm.ingest_event(db, "printer.offline", {"printer_name": "Drop1"})
    assert not farm_fake.told                      # it printed nothing
    set_setting(db, "farm_prints", {"Drop1": {"job": "cube", "since": "2026-12-31T05:00:00+00:00", "paused": False}})
    farm.ingest_event(db, "printer.offline", {"printer_name": "Drop1"})
    assert farm_fake.told[-1][0] == "printer_offline"
    set_setting(db, "farm_prints", None)


@pytest.fixture
def mail(monkeypatch):
    from app import tasks
    from app.config import settings
    sent = []
    monkeypatch.setattr(settings(), "smtp_host", "mail.example")
    monkeypatch.setattr(tasks, "send_mail", lambda subject, body, db=None, to=None, **kw: sent.append(sorted(to)))
    return sent


@pytest.fixture
def two(db, monkeypatch):
    """Two people on the alert list; the second turned filament alerts off and takes the rest by email instead of the app."""
    from app.models import User
    from app.services import push, teams
    a = User(sub="reach-a", username="reach-a", email="A@example.com", prefs={})
    b = User(sub="reach-b", username="reach-b", email="b@example.com", prefs={"alerts_off": ["filament_low"], "push": "off"})
    db.add_all([a, b])
    db.flush()
    monkeypatch.setattr(push, "members", lambda db: [a, b])
    monkeypatch.setattr(teams, "alert_recipients", lambda db: ["A@example.com", "b@example.com", "list@example.com"])
    return a, b


def _send(db, kind, channels=("push", "email")):
    from app.services import alerts
    return alerts.deliver(db, {"kind": kind, "title": "t", "message": "m", "channels": list(channels)})


def test_what_i_get_covers_the_mail_and_nobody_gets_two(db, mail, two):
    _send(db, "filament_low")
    assert mail == [["A@example.com", "list@example.com"]]
    mail.clear()
    _send(db, "alarm")
    assert mail == [["A@example.com", "b@example.com", "list@example.com"]]


def test_without_a_mail_server_nothing_counts_as_mailed(db, two, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings(), "smtp_host", "")
    out = _send(db, "alarm")
    assert out["email"] == "failed: no mail server is set up"
    assert out["push"].startswith("failed") and "no mail server" in out["push"]


def test_quiet_hours_go_by_the_hubs_own_time_zone(db):
    from app.kv import set_setting
    from app.services import alerts
    try:
        set_setting(db, "alert_rules", None)
        set_setting(db, "timezone", "Europe/Berlin")
        assert alerts.rules(db)["timezone"] == "Europe/Berlin"
        set_setting(db, "alert_rules", {"timezone": "Asia/Tokyo"})
        assert alerts.rules(db)["timezone"] == "Asia/Tokyo"
    finally:
        set_setting(db, "alert_rules", None)
        set_setting(db, "timezone", None)


def test_saving_another_rule_keeps_following_the_hubs_time_zone(env):
    from fastapi.testclient import TestClient
    from app.db import session_scope
    from app.kv import set_setting, setting
    from app.main import app
    r = TestClient(app).put("/api/farm/settings", json={"alert_rules": {"quiet_start": "21:00"}})
    assert r.status_code == 200 and r.json()["alert_rules"]["quiet_start"] == "21:00"
    with session_scope() as db:
        assert "timezone" not in setting(db, "alert_rules")
        set_setting(db, "alert_rules", None)


def test_the_test_names_how_each_way_went(env, mail, monkeypatch):
    from app.services import alerts, teams
    monkeypatch.setattr(teams, "alert_recipients", lambda db: ["A@example.com"])
    monkeypatch.setattr(alerts, "configured", lambda: ["push", "email", "ntfy"])
    monkeypatch.setattr(alerts, "_conn", lambda: {"ntfy_url": "https://ntfy.example/x"})
    monkeypatch.setattr(alerts, "_ntfy", lambda *a: (_ for _ in ()).throw(RuntimeError("no answer")))
    ok, says = alerts.send_test()
    assert not ok and says == "Email: sent, ntfy: failed: no answer" and mail
    monkeypatch.setattr(alerts, "configured", lambda: ["push"])
    assert alerts.send_test() == (False, "No way is set up yet: turn notifications on in the phone app, or add email, ntfy, Telegram or Slack.")
