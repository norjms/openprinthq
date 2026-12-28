"""What is done by hand between printing an order and shipping it (services/order_steps.py)."""
from itertools import count

from fastapi.testclient import TestClient


_number = count(501)


def _order(status="processing"):
    n = str(next(_number))
    from app.db import SessionLocal
    from app.models import Order
    with SessionLocal() as db:
        o = Order(number=n, ext_id=n, status=status)
        db.add(o)
        db.commit()
        return o.id


def _mine(c, oid):
    return next(o for o in c.get("/api/orders").json() if o["id"] == oid)


def test_no_steps_until_the_team_names_some(env):
    from app.main import app
    c, oid = TestClient(app), _order()
    c.put("/api/order-steps", json={"steps": []})
    assert c.get("/api/order-steps").json() == []
    assert _mine(c, oid)["steps"] == [] and _mine(c, oid)["problem"] is None


def test_steps_are_named_ticked_and_keep_what_was_done_when_renamed(env):
    from app.main import app
    c, oid = TestClient(app), _order()
    check, pack = c.put("/api/order-steps", json={"steps": [{"name": " Check   the prints "}, {"name": "Pack"}, {"name": "pack"}, {"name": " "}]}).json()
    assert (check["name"], pack["name"]) == ("Check the prints", "Pack")
    r = c.post(f"/api/orders/{oid}/steps/{check['id']}", json={"done": True})
    assert r.status_code == 200 and [s["done"] for s in r.json()["steps"]] == [True, False]
    first = _mine(c, oid)["steps"][0]
    assert first["by"] and first["at"]
    # renamed and moved: the order keeps what was done, a made-up id gets one of its own
    out = c.put("/api/order-steps", json={"steps": [{"id": "nonsense", "name": "Clean"}, {"id": check["id"], "name": "Look it over"}]}).json()
    assert out[0]["id"] != "nonsense" and out[1]["id"] == check["id"]
    assert [(s["name"], s["done"]) for s in _mine(c, oid)["steps"]] == [("Clean", False), ("Look it over", True)]
    c.post(f"/api/orders/{oid}/steps/{check['id']}", json={"done": False})
    assert not any(s["done"] for s in _mine(c, oid)["steps"])
    assert c.post(f"/api/orders/{oid}/steps/gone", json={}).status_code == 404


def test_a_finished_order_shows_only_what_was_done(env):
    from app.db import SessionLocal
    from app.main import app
    from app.models import Order
    c, oid = TestClient(app), _order()
    a, _ = c.put("/api/order-steps", json={"steps": [{"name": "Check"}, {"name": "Pack"}]}).json()
    c.post(f"/api/orders/{oid}/steps/{a['id']}", json={})
    with SessionLocal() as db:
        db.get(Order, oid).status = "completed"
        db.commit()
    assert [s["name"] for s in _mine(c, oid)["steps"]] == ["Check"]


def test_what_is_wrong_stands_on_the_order_until_it_is_solved(env):
    from app.main import app
    c, oid = TestClient(app), _order()
    assert c.put(f"/api/orders/{oid}/problem", json={"text": "  a crack  in the lid "}).json() == {"problem": "a crack in the lid"}
    assert _mine(c, oid)["problem"] == "a crack in the lid"
    assert c.put(f"/api/orders/{oid}/problem", json={"text": ""}).json() == {"problem": None}
