"""Every background job has a name in plain words on Sync health (frontend/src/lib/jobNames.js)."""
import re
from pathlib import Path


def test_every_job_has_a_name_people_understand():
    from app import tasks  # noqa: F401  (registers the handlers)
    from app.jobs import HANDLERS
    text = (Path(__file__).parents[2] / "frontend/src/lib/jobNames.js").read_text(encoding="utf-8")
    named = set(re.findall(r"^  '([a-z_.]+)':", text, re.M))
    ours = {kind for kind, fn in HANDLERS.items() if fn.__module__.startswith("app.")}     # not the ones tests make up
    assert ours - named == set(), "add these to frontend/src/lib/jobNames.js"


def test_sync_health_knows_what_this_hub_has(env, monkeypatch):
    from fastapi.testclient import TestClient
    from app.config import settings
    from app.main import app
    from app.services import connections
    monkeypatch.setattr(settings(), "dev_auth_bypass", True)
    monkeypatch.setattr(connections, "get", lambda kind, required=True: {"url": "x"} if kind == "spoolman" else None)
    with TestClient(app) as c:
        assert c.get("/api/jobs/sources").json() == {"has": ["spoolman"]}
