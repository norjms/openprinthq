"""Buying and counting parts (OPHQ-359), with a pretend InvenTree that counts the way the real one does."""
import secrets as _s

import pytest


class FakeTree:
    """In InvenTree an order's line counts the supplier's packs; what is on order counts pieces."""

    def __init__(self, base):
        self.base, self.pack, self.supplied = base, 100, True
        self.stocks = [{"pk": base, "quantity": 6.0}, {"pk": base + 1, "quantity": 4.0}]
        self.lines, self.orders, self.removed = [], [], []

    def parts(self, **k):
        out = [{"pk": self.base, "name": f"Magnet {self.base}", "in_stock": sum(s["quantity"] for s in self.stocks), "ordering": sum(n for _, n in self.lines) * self.pack,
                "minimum_stock": 0}, {"pk": self.base + 1, "name": f"Box {self.base}", "in_stock": 3, "ordering": 0, "minimum_stock": 5},
               {"pk": self.base + 2, "name": f"Nozzle {self.base}", "in_stock": 9, "ordering": 0, "minimum_stock": 5}]
        return out

    def supplier_parts(self):
        return [{"part": self.base, "supplier": 7, "pk": 70, "supplier_detail": {"name": "Magnets Inc"}, "pack_quantity_native": self.pack}] if self.supplied else []

    def create_purchase_order(self, supplier, reference=None, description=""):
        self.orders.append(supplier)
        return {"pk": len(self.orders), "reference": f"PO-{len(self.orders):04d}"}

    def add_po_line(self, order, part, qty):
        self.lines.append((part, qty))

    def stock(self, **k):
        return self.stocks

    def locations(self):
        return []

    def remove_stock(self, items, notes=""):
        self.removed.append(items)
        for i in items:
            next(s for s in self.stocks if s["pk"] == i["pk"])["quantity"] -= i["quantity"]


@pytest.fixture
def tree(env, monkeypatch):
    """One product, not on sale yet, that needs 30 magnets a piece."""
    from fastapi.testclient import TestClient
    from app.db import session_scope
    from app.main import app
    from app.models import BomPart, Model, PartCache, Product
    from app.routers import ops
    from app.services import inventory
    fake = FakeTree(900_000 + _s.randbelow(10**5) * 5)
    monkeypatch.setattr(ops, "inventree", lambda: fake)
    monkeypatch.setattr(inventory, "inventree", lambda: fake)
    with session_scope() as db:
        kept = [r.inventree_part_id for r in db.query(PartCache)]
        m = Model(code=f"PT-{fake.base}", name="Lamp", slug=f"lamp-{fake.base}")
        db.add(m)
        db.flush()
        p = Product(model_id=m.id, sku=f"PT-{fake.base}", title="Lamp", target_buffer=5, live=False)
        db.add(p)
        db.flush()
        db.add(BomPart(product_id=p.id, inventree_part_id=fake.base, name="Magnet", qty=30))
        inventory.refresh_parts(db)
        mid = m.id
    fake.hub = TestClient(app)
    fake.kept = kept
    yield fake
    with session_scope() as db:
        db.delete(db.get(Model, mid))
        db.query(PartCache).filter(PartCache.inventree_part_id >= 900_000).delete()


def test_an_order_is_in_packs_for_what_the_page_shows_and_made_once(tree):
    c = tree.hub
    mine = lambda q: {p["part_id"]: p for p in c.get(f"/api/planner?include={q}").json()["parts"]}
    assert tree.base not in mine("live")                      # not on sale: only in the planning view
    assert mine("all")[tree.base]["buy_packs"] == 2           # 150 wanted, 10 there, packs of 100
    r = c.post("/api/planner/purchase-orders?include=all").json()
    assert r["purchase_orders"] == ["PO-0001"] and tree.lines == [(70, 2)]
    assert f"Box {tree.base}" in r["no_supplier"]
    assert mine("all")[tree.base]["buy_packs"] == 0           # the page knows at once
    assert c.post("/api/planner/purchase-orders?include=all").json()["purchase_orders"] == [] and len(tree.orders) == 1


def test_a_low_part_is_on_the_shopping_list(tree):
    parts = {p["part_id"]: p for p in tree.hub.get("/api/planner").json()["parts"]}
    box = parts[tree.base + 1]
    assert (box["short"], box["buy_packs"], box["used_by"]) == (2, 2, ["Low at 5"])
    assert tree.base + 2 not in parts                         # nine of them, low at five: fine


def test_no_more_is_taken_than_there_is(tree):
    c = tree.hub
    r = c.post(f"/api/inventory/parts/{tree.base}/adjust", json={"delta": -11})
    assert r.status_code == 409 and "only 10" in r.json()["detail"] and not tree.removed
    assert c.post(f"/api/inventory/parts/{tree.base}/adjust", json={"delta": -7}).status_code == 200
    assert tree.removed == [[{"pk": tree.base, "quantity": 6.0}, {"pk": tree.base + 1, "quantity": 1.0}]]


def test_without_inventree_the_buttons_answer_in_words(env, monkeypatch):
    from fastapi.testclient import TestClient
    from app.clients.base import ApiError
    from app.main import app
    from app.routers import ops
    c = TestClient(app)
    for call in (lambda: c.post("/api/inventory/parts", json={"name": "X"}), lambda: c.post("/api/planner/purchase-orders"),
                 lambda: c.post("/api/inventory/parts/1/adjust", json={"delta": 1})):
        r = call()
        assert r.status_code == 409 and "InvenTree is not connected" in r.json()["detail"]

    def down():
        raise ApiError("inventree", None, "connection refused")
    monkeypatch.setattr(ops, "inventree", down)
    r = c.post("/api/planner/purchase-orders")
    assert (r.status_code, r.json()["detail"]) == (502, "InvenTree does not answer")
