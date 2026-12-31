"""The shop for the app on a big screen: every call answers like the web page's own, with the phone's kind of key."""
import json

import pytest
from fastapi.testclient import TestClient

from test_mobile_farm import _as

M = "/api/mobile/v1"


@pytest.fixture
def c(env):
    from app.main import app
    return TestClient(app)


@pytest.fixture
def order(c):
    """An order that is in no store, with one line that isn't one of our products."""
    from datetime import datetime, timezone
    from app.db import session_scope
    from app.models import Order, OrderLine
    with session_scope() as db:
        o = Order(channel="hub", ext_id="H-ship", number="H-ship", status="processing", customer="Robin Vale", total=12.0,
                  currency="USD", placed_at=datetime.now(timezone.utc), raw={}, lines=[OrderLine(name="Sign", qty=1)])
        db.add(o)
        db.flush()
        out = o.id, o.lines[0].id
    yield out
    with session_scope() as db:
        db.delete(db.get(Order, out[0]))


def test_the_same_answers_as_the_web(c):
    assert c.get(f"{M}/skus").json()["skus"] == c.get("/api/skus").json()
    assert c.get(f"{M}/quotes/settings").json() == c.get("/api/quotes/settings").json()
    plan = c.get("/api/planner?include=all").json()
    assert c.get(f"{M}/shopping-list?include=all").json() == {"filament": plan["filament"], "parts": plan["parts"]}
    assert c.get(f"{M}/shopping-list?include=other").status_code == 422
    r = c.get(f"{M}/reports?days=7").json()
    assert set(r) == {"days", "farm", "filament", "prints", "profit"} and set(r["prints"]) == {"colors", "tags"}
    web = c.get("/api/reports/farm?days=7").json()
    assert {**r["farm"], "since": None} == {**web, "since": None}
    assert r["profit"]["totals"] == c.get("/api/reports/profit?days=7").json()["totals"]


def test_ship_with_a_tracking_number(c, order):
    r = c.post(f"{M}/orders/{order[0]}/ship", json={"company": "UPS", "number": "1Z9"})
    assert r.status_code == 200, r.text
    assert c.get(f"{M}/orders/{order[0]}").json()["status"] == "completed"
    assert c.post(f"{M}/orders/999999/ship", json={}).status_code == 404


def test_a_new_order_says_what_is_missing(c):
    r = c.post(f"{M}/orders", json={"customer": {"first_name": ""}, "lines": []})
    assert r.status_code in (400, 422)
    r = c.post(f"{M}/orders", json={"customer": {"first_name": "Robin"}, "lines": [{"sku": "NO-SUCH-SKU"}]})
    assert r.status_code == 400 and "NO-SUCH-SKU" in r.json()["detail"]


def test_a_lines_own_file(c, order, monkeypatch):
    from app import clients
    files = [{"id": 5, "filename": "sign.gcode.3mf"}, {"id": 6, "filename": "sign.stl"}, {"id": 7, "filename": "sign.bgcode"}]

    class Farm:
        kind = "openprinthq"

        def e(self, method, path, **kw):
            return files if path.startswith("/library/files?") else next(f for f in files if path.endswith(f"/{f['id']}"))
    monkeypatch.setattr(clients, "farm", lambda: Farm())
    assert c.get(f"{M}/print-files").json() == {"files": [{"id": 7, "name": "sign.bgcode"}, {"id": 5, "name": "sign.gcode.3mf"}]}
    from app.services import farm
    monkeypatch.setattr(farm, "on_order", lambda *a, **k: None)
    url = f"{M}/orders/{order[0]}/lines/{order[1]}/file"
    assert c.put(url, json={"file_id": 6}).status_code == 400
    assert c.put(url, json={"file_id": 7}).status_code == 200                 # PrusaSlicer's packed G-code
    assert c.put(url, json={"file_id": 5}).status_code == 200
    assert c.get(f"{M}/orders/{order[0]}").json()["lines"][0]["file_id"] == 5


def test_the_calculators_pictures_come_from_this_api():
    from app.routers.mobile_shop import _priced
    d = _priced({"id": 7, "previews": ["/api/quotes/7/preview/a.png"]})
    assert d["previews"] == ["/quotes/7/preview/a.png"] and json.dumps(d)


@pytest.mark.parametrize("method,path", [("post", "/orders"), ("post", "/orders/1/ship"), ("get", "/print-files"),
                                         ("put", "/orders/1/lines/1/file"), ("put", "/quotes/settings")])
def test_someone_who_may_only_look(c, monkeypatch, method, path):
    _as(monkeypatch, "view")
    kw = {} if method == "get" else {"json": {"customer": {"first_name": "A"}, "lines": []} if path == "/orders" else {}}
    assert getattr(c, method)(M + path, **kw).status_code == 403
    assert c.get(f"{M}/reports").status_code == 200
