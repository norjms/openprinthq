"""The installer says how the nightly backup went (OPHQ-335): one that failed is an alert until a good one."""
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from test_update_notices import _alerts, _key, installer  # noqa: F401 - the fixture

REF = "alert:backup"


@pytest.fixture
def client():
    return TestClient(__import__("app.main", fromlist=["app"]).app)


@pytest.fixture
def quiet(monkeypatch):
    from app.services import alerts
    state = {"now": False}
    monkeypatch.setattr(alerts, "quiet_now", lambda r, at=None: state["now"])
    return state


def _say(client, headers, ok=False, title="The hub's backup failed"):
    return client.post("/api/setup/v1/backups", headers=headers,
                       json={"ok": ok, "title": title, "message": "There is not enough free disk space."})


def _sends():
    from sqlalchemy import select

    from app.db import session_scope
    from app.models import Job
    with session_scope() as db:
        return [(j.id, j.run_after, dict(j.payload)) for j in
                db.execute(select(Job).where(Job.kind == "alerts.send", Job.ref == REF, Job.state == "queued")).scalars()]


@pytest.fixture(autouse=True)
def _clean():
    yield
    from sqlalchemy import delete

    from app.db import session_scope
    from app.models import Job
    with session_scope() as db:
        db.execute(delete(Job).where(Job.kind == "alerts.send", Job.ref == REF))


def test_a_failed_backup_is_one_open_alert_until_a_good_one(client, installer, quiet):  # noqa: F811
    assert "push" in _say(client, installer).json()["channels"]
    _say(client, installer)
    found = _alerts(REF)
    assert [(k, s, n) for _, k, s, _, _, n in found] == [("backup_failed", "open", 2)]
    assert _say(client, installer, ok=True, title="Backups work again").status_code == 200
    assert _alerts(REF)[0][2] == "resolved"


def test_a_failure_in_the_night_is_sent_in_the_morning_unless_it_is_over_by_then(client, installer, quiet):  # noqa: F811
    from app.db import session_scope
    from app.services import alerts
    from app.tenant import use_team
    quiet["now"] = True
    assert "push" in _say(client, installer).json()["channels"]
    (_, after, payload), = _sends()
    after = after if after.tzinfo else after.replace(tzinfo=timezone.utc)
    assert (after - datetime.now(timezone.utc)).total_seconds() > 1      # not now
    with session_scope() as db, use_team(1):
        assert alerts.over(db, payload) is False
    _say(client, installer, ok=True)
    with session_scope() as db, use_team(1):
        assert alerts.over(db, payload) is True and alerts.deliver(db, payload) == {}


def test_quiet_hours_end_at_the_next_morning():
    from app.services.alerts import quiet_left
    r = {"quiet_end": "07:00", "timezone": "America/Chicago"}
    assert quiet_left(r, datetime(2026, 12, 31, 9, 30, tzinfo=timezone.utc)) == 3.5 * 3600     # 3:30 AM
    assert quiet_left(r, datetime(2026, 12, 31, 5, 0, tzinfo=timezone.utc)) == 8 * 3600        # 11 PM
    assert quiet_left(r, datetime(2027, 3, 14, 7, 0, tzinfo=timezone.utc)) == 5 * 3600         # the clocks go forward


def test_only_the_installers_key_may_say_so(client, installer, monkeypatch):  # noqa: F811
    from app.config import settings
    monkeypatch.setattr(settings(), "dev_auth_bypass", False)
    other, _ = _key("not the installer")
    assert _say(client, {"Authorization": f"Bearer {other}"}).status_code == 403


def test_the_guided_fix_opens_the_backups_page(client, installer, quiet):  # noqa: F811
    from app.db import session_scope
    from app.models import Alert
    from app.services import alert_fixes, alert_inbox
    from app.tenant import use_team
    _say(client, installer)
    aid = [a for a in _alerts(REF) if a[2] == "open"][-1][0]
    with session_scope() as db, use_team(1):
        a = db.get(Alert, aid)
        assert alert_inbox.view(a)["fixable"] == "guided"
        paths = {p["id"]: p for p in alert_fixes.describe(db, a)["paths"]}
        assert paths["open"]["open"]["web"] == "/manage/#backups"
        assert alert_fixes.run(db, a, "later", {}, "tester")["closed"] is True
