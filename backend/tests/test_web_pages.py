"""The web pages' own calls under the phone API."""
import pytest
from fastapi.testclient import TestClient

from test_mobile_farm import _as

W = "/api/mobile/v1/web"


@pytest.fixture
def c(env):
    from app.main import app
    return TestClient(app)


def test_a_page_answers_the_same_under_the_phone_api(c):
    for path in ("/slicing/review?limit=1", "/slicing/grid", "/slicing/problems", "/models", "/categories", "/designers"):
        a, b = c.get("/api" + path), c.get(W + path)
        assert a.status_code == b.status_code == 200, path
        assert a.json() == b.json()


def test_other_pages_stay_closed(c):
    # People, connections, devices and settings have their own rules: test_phone_admin.py.
    for path in ("/api-keys", "/farm/settings", "/settingsx", "/teams", "/modelsx", "/models/%2e%2e/connections", "/mobile/v1/me"):
        assert c.get(W + path).status_code in (404, 405), path


def test_the_permission_is_the_pages_own(c, monkeypatch):
    _as(monkeypatch, "view")
    assert c.get(f"{W}/slicing/review").status_code == 200
    assert c.post(f"{W}/slice-results/bulk-approve", json={"ids": []}).status_code == 403
