"""The API reference opens for people who are signed in, with nothing fetched from outside the hub."""
import re

from fastapi.testclient import TestClient


def test_the_api_reference_loads_only_from_the_hub(env, monkeypatch):
    from app.config import settings
    from app.main import app
    monkeypatch.setattr(settings(), "dev_auth_bypass", True)
    with TestClient(app) as c:
        page = c.get("/api/docs")
    assert page.status_code == 200
    wanted = re.findall(r'(?:src|href)="([^"]+)"', page.text)
    assert "/api-viewer/swagger-ui-bundle.js" in wanted
    assert all(w.startswith("/") for w in wanted), wanted
