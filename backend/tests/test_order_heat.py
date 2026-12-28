"""Units ordered per tag, category or color over time (services/order_heat.py)."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def c(env):
    from app.db import session_scope
    from app.main import app
    from app.models import Category, Model, Order, OrderLine, Product, Variant
    at = datetime.now(timezone.utc)
    with session_scope() as db:
        cat = Category(name="Heat pots", slug="heat-pots")
        db.add(cat)
        db.flush()
        m = Model(code="HEAT-1", name="Heat pot", slug="heat-pot", tags=["Garden", "garden", "Gift "], category_id=cat.id)
        bare = Model(code="HEAT-2", name="Heat hook", slug="heat-hook", tags=[])
        db.add_all([m, bare])
        db.flush()
        p, p2 = Product(model_id=m.id, sku="HEAT-1", title="Heat pot"), Product(model_id=bare.id, sku="HEAT-2", title="Heat hook")
        db.add_all([p, p2])
        db.flush()
        v = Variant(product_id=p.id, sku="HEAT-1-R", color_name="Red")
        db.add(v)
        db.flush()

        def order(n, status, days, lines, test=False):
            o = Order(number=n, ext_id=n, status=status, placed_at=at - timedelta(days=days), is_test=test)
            o.lines = [OrderLine(sku=s, name=s, qty=q, product_id=pid, variant_id=vid) for s, q, pid, vid in lines]
            db.add(o)
        order("heat-1", "processing", 0, [("HEAT-1-R", 3, p.id, v.id), ("HEAT-2", 1, p2.id, None)])
        order("heat-2", "completed", 5, [("HEAT-1", 2, p.id, None)])
        order("heat-3", "refunded", 0, [("HEAT-1", 50, p.id, None)])
        order("heat-4", "completed", 0, [("HEAT-1", 50, p.id, None)], test=True)
        order("heat-5", "completed", 200, [("HEAT-1", 7, p.id, None)])
    yield TestClient(app)
    with session_scope() as db:
        for o in db.query(Order).filter(Order.number.like("heat-%")).all():
            db.delete(o)
        db.flush()
        for m in db.query(Model).filter(Model.code.like("HEAT-%")).all():
            for p in db.query(Product).filter(Product.model_id == m.id).all():
                db.query(Variant).filter(Variant.product_id == p.id).delete()
                db.delete(p)
            db.flush()
            db.delete(m)
        db.flush()
        db.query(Category).filter(Category.slug == "heat-pots").delete()


def test_by_tag_by_day(c):
    d = c.get("/api/reports/orders?days=30").json()
    assert d["step"] == "day" and len(d["columns"]) == 30
    rows = {r["name"]: r for r in d["rows"]}
    assert set(rows) == {"Garden", "Gift"} and rows["Garden"]["units"] == 5       # a tag written twice counts once
    assert rows["Gift"]["cells"][-1] == 3 and rows["Gift"]["cells"][-6] == 2
    assert (d["total"], d["orders"], d["without"]) == (6, 2, 1)


def test_by_category_and_color_over_a_year(c):
    d = c.get("/api/reports/orders?days=365&by=category").json()
    assert d["step"] == "month" and [r["units"] for r in d["rows"]] == [12] and d["columns"] == sorted(set(d["columns"]))
    assert all(x.endswith("-01") for x in d["columns"])
    red = c.get("/api/reports/orders?days=90&by=color").json()
    assert red["step"] == "week" and [(r["name"], r["units"]) for r in red["rows"]] == [("Red", 3)]
    assert c.get("/api/reports/orders?by=weather").status_code == 400
