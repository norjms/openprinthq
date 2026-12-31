"""Release trains and automatic updates (docs/updates.md): the owner's answers in the hub, and the installer's side
of the API, which only the key made at setup may use."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from tests.test_crafts import _get, _key, _set
from tests.test_teams import as_user, people, real_auth  # noqa: F401  (fixtures)
from tests.test_update_notices import _alerts, _outside_quiet_hours, installer  # noqa: F401  (fixtures)

FIELDS = ("release_train", "auto_update", "update_request", "update_status", "update_status_at")
STATUS = {"running": {"number": 151, "version": "2026.12.22-151"}, "available": None}


@pytest.fixture(autouse=True)
def keep_installation():
    saved = _get(*FIELDS)
    _set(**dict.fromkeys(FIELDS))
    yield
    _set(**saved)


@pytest.fixture
def client():
    from app.main import app
    return TestClient(app)


def _says(client, installer, status=STATUS, done=None):  # noqa: F811
    r = client.put("/api/setup/v1/release", headers=installer, json={"status": status, "request_done": done})
    assert r.status_code == 200, r.text


def test_updates_01_a_new_hub_is_on_stable_with_automatic_updates_off(client):
    body = client.get("/api/updates/v1", headers=_key()).json()
    assert (body["train"], body["automatic"]) == ("stable", False)
    assert [t["id"] for t in body["trains"]] == ["stable", "beta", "nightly"]
    assert body["installer"] is False and body["status"] is None and body["requested"] is None


def test_updates_01b_until_stable_has_a_version_a_hub_nobody_chose_for_is_on_beta(client, installer):  # noqa: F811
    beta, stable = {"number": 7, "version": "2026.12.31-7"}, {"number": 6, "version": "2026.12.30-6"}

    def on():
        return client.get("/api/setup/v1/release", headers=installer).json()["train"]

    assert on() == "stable"                                     # nothing read yet
    _says(client, installer, {**STATUS, "trains": {"stable": None, "beta": beta, "nightly": None}})
    assert on() == "beta"
    _says(client, installer, {**STATUS, "trains": {"stable": stable, "beta": beta, "nightly": None}})
    assert on() == "stable"
    # A train the owner chose stays, whatever is on it.
    client.put("/api/updates/v1", headers=_key(), json={"train": "stable"})
    _says(client, installer, {**STATUS, "trains": {"stable": None, "beta": beta, "nightly": None}})
    assert on() == "stable"


def test_updates_02_the_installer_reads_the_answers_and_the_page_shows_what_it_said(client, installer):  # noqa: F811
    r = client.put("/api/updates/v1", headers=_key(), json={"train": "beta"})
    assert r.status_code == 200 and r.json()["train"] == "beta" and r.json()["automatic"] is False
    client.put("/api/updates/v1", headers=_key(), json={"automatic": True})
    found = client.get("/api/setup/v1/release", headers=installer).json()
    assert (found["train"], found["automatic"], found["timezone"]) == ("beta", True, "America/Chicago")
    # Choosing another train has it checked at once, so the page shows what the train has.
    assert found["request"]["kind"] == "check"
    _says(client, installer, done=found["request"]["id"])
    body = client.get("/api/updates/v1", headers=_key()).json()
    assert body["installer"] is True and body["status"] == STATUS and body["requested"] is None
    assert client.get("/api/setup/v1/release", headers=installer).json()["request"] is None
    # The same train again asks for nothing.
    client.put("/api/updates/v1", headers=_key(), json={"train": "beta"})
    assert client.get("/api/setup/v1/release", headers=installer).json()["request"] is None


def test_updates_03_a_press_reaches_the_installer_once_and_does_not_wait_for_days(client, installer):  # noqa: F811
    assert client.post("/api/updates/v1/install", headers=_key()).status_code == 409  # nobody to do it
    _says(client, installer)
    r = client.post("/api/updates/v1/install", headers=_key())
    assert r.status_code == 202 and r.json()["requested"] == "install"
    asked = client.get("/api/setup/v1/release", headers=installer).json()["request"]
    assert asked["kind"] == "install"
    _says(client, installer, done="another")     # an answer to an older press leaves this one
    assert client.get("/api/setup/v1/release", headers=installer).json()["request"] == asked
    old = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    _set(update_request={**asked, "at": old})
    assert client.get("/api/setup/v1/release", headers=installer).json()["request"] is None
    assert client.post("/api/updates/v1/reboot", headers=_key()).status_code == 422


def test_updates_04_an_installer_gone_quiet_is_not_answering(client, installer):  # noqa: F811
    _says(client, installer)
    _set(update_status_at=datetime.now(timezone.utc) - timedelta(minutes=6))
    body = client.get("/api/updates/v1", headers=_key()).json()
    assert body["installer"] is False and body["status"] == STATUS


def test_updates_05_only_the_owner_or_a_first_team_admin_changes_them(client, installer):  # noqa: F811
    reader = _key(scopes=("read",))
    _says(client, installer)
    assert client.get("/api/updates/v1", headers=reader).json()["can_change"] is False
    for call in (lambda: client.put("/api/updates/v1", headers=reader, json={"automatic": True}),
                 lambda: client.post("/api/updates/v1/install", headers=reader),
                 lambda: client.post("/api/updates/v1/check", headers=reader)):
        assert call().status_code == 403
    assert client.put("/api/updates/v1", headers=_key(), json={"train": "edge"}).status_code == 422
    # The installer's side is for the key made at setup alone, an admin's key included.
    assert client.get("/api/setup/v1/release", headers=_key(scopes=("read", "write", "admin"))).status_code == 403
    assert client.put("/api/setup/v1/release", headers=reader, json={"status": {}}).status_code == 403
    assert client.put("/api/setup/v1/release", headers=installer,
                      json={"status": {"x": "y" * 200_000}}).status_code == 413


def test_updates_06_the_alert_opens_the_updates_page_and_can_be_put_away(client, installer):  # noqa: F811
    from app.db import session_scope
    from app.models import Alert
    from app.services import alert_fixes
    from app.tenant import use_team
    body = {"part": "openprinthq", "version": "2026.12.23-155", "title": "OpenPrintHQ 2026.12.23-155 is ready"}
    assert client.post("/api/setup/v1/updates", headers=installer, json=body).status_code == 200
    aid = [a for a in _alerts("alert:update:openprinthq") if a[2] == "open"][0][0]
    with session_scope() as db, use_team(1):
        a = db.get(Alert, aid)
        paths = {p["id"]: p for p in alert_fixes.describe(db, a)["paths"]}
        assert paths["install"]["open"]["web"] == "/settings?tab=updates"
        said = alert_fixes.run(db, a, "later", {}, "tester")
        assert said["closed"] is True and "Settings, Updates" in said["message"]
