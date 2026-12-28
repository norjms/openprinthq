"""Other SKUs for products, sets, what a buyer typed, orders in no store, and the ordered color on the printer."""
import types

import pytest

from tests.test_manual_orders import FarmForOrders


class ColorFarm(FarmForOrders):
    slots = [{"slot_id": 1, "type": "PLA", "color": "#FF0000"}]

    def file_filaments(self, ref):
        return self.slots

    def submit_job(self, file_ref=None, quantity=1, job_name=None, filaments=None, **kw):
        self.sent = getattr(self, "sent", []) + [(str(file_ref), quantity, filaments)]
        return super().submit_job(file_ref, quantity, job_name)

    def e(self, method, path, **kw):
        return {"id": 55, "filename": "ann.gcode.3mf"}


@pytest.fixture
def rig(env, monkeypatch):
    from fastapi.testclient import TestClient
    from app import clients
    from app.db import session_scope
    from app.main import app
    from app.models import BomFilament, Model, Product, Variant
    from app.services import farm, shop, stores
    f = ColorFarm()
    for where in ((farm, "_client"), (shop, "farm"), (clients, "farm")):
        monkeypatch.setattr(*where, lambda: f)
    monkeypatch.setattr(shop, "print_files", lambda p: [types.SimpleNamespace(filename="part.gcode.3mf")])
    monkeypatch.setattr(shop, "ensure_farm_file", lambda x, c=None, name=None, kind=None: "700" if "VASE" in (name or "") else "701")
    monkeypatch.setattr(farm, "routing", lambda db: "hub")
    monkeypatch.setattr(stores, "connected", lambda ch, team_id=None: False)
    ids = {}
    with session_scope() as db:
        for sku in ("SKU-VASE", "SKU-LID"):
            p = db.query(Product).filter(Product.sku == sku).first()
            if not p:
                m = Model(code=sku, name=sku.title(), slug=sku.lower())
                db.add(m)
                db.flush()
                p = Product(model_id=m.id, sku=sku, title=sku.title(), price=5)
                p.variants = [Variant(sku=f"{sku}-BLUE", color_name="Blue", color_hex="0000FF", material="PLA"),
                              Variant(sku=f"{sku}-RED", color_name="Red", color_hex="#FF0000", material="PLA")]
                p.filaments = [BomFilament(follows_variant=True, material="PLA", grams=10)]
                db.add(p)
                db.flush()
            p.personalized = False
            ids[sku] = (p.id, {v.color_name: v.id for v in p.variants})
    return TestClient(app), f, ids


def _woo(oid, sku, meta=(), qty=1, status="on-hold"):
    return {"id": oid, "number": str(oid), "status": status, "total": "9", "billing": {"first_name": "Ann"},
            "line_items": [{"id": oid * 10, "sku": sku, "name": "Thing", "quantity": qty, "meta_data": list(meta)}]}


def test_an_unknown_sku_becomes_a_set_and_the_open_order_follows(rig):
    from app.db import session_scope
    from app.models import Order
    from app.services import availability, farm, shop
    c, f, ids = rig
    with session_scope() as db:
        oid = shop.upsert_order(db, _woo(81001, "GIFT-SET", qty=2, status="processing")).id
    with session_scope() as db:
        assert db.get(Order, oid).lines[0].product_id is None
        before = sum(availability.load_snapshot(db).fil_demand.values())
    bad = c.post("/api/sku-aliases", json={"sku": "SKU-VASE", "items": [{"sku": "SKU-LID"}]})
    assert bad.status_code == 400 and "already" in bad.json()["detail"]
    r = c.post("/api/sku-aliases", json={"sku": "GIFT-SET", "items": [{"sku": "SKU-VASE-BLUE"}, {"sku": "SKU-LID", "qty": 3}]})
    assert r.status_code == 200 and r.json()["orders_fixed"] == 1, r.text
    assert c.post("/api/sku-aliases", json={"sku": "gift-set", "items": [{"sku": "SKU-LID"}]}).status_code == 400
    with session_scope() as db:
        after = sum(availability.load_snapshot(db).fil_demand.values())
        assert after - before == pytest.approx((1 + 3) * 2 * 10 * 1.05)
        out = farm.route_order(db, oid)
        assert out["problems"] == [] and out["jobs"] == 2
        assert [(x[0], x[1]) for x in f.sent] == [("700", 2), ("701", 6)]
        assert f.sent[0][2] == [{"slot_id": 1, "type": "PLA", "color": "#0000FF", "by_level": True}] and f.sent[1][2] is None
    row = next(o for o in c.get("/api/orders").json() if o["id"] == oid)
    assert [p["qty"] for p in row["lines"][0]["parts"]] == [2, 6]
    assert c.delete(f"/api/sku-aliases/{r.json()['id']}").json() == {"ok": True}


def test_a_color_in_the_options_and_the_file_in_that_color(rig):
    from app.db import session_scope
    from app.services import farm, shop
    c, f, ids = rig
    meta = [{"key": "pa_color", "value": "red", "display_key": "Color", "display_value": "Red"},
            {"key": "Engraving", "value": "Ann &amp; <b>Bo</b>"}, {"key": "_hidden", "value": "x"}]
    with session_scope() as db:
        o = shop.upsert_order(db, _woo(81002, "SKU-VASE", meta))
        ln = o.lines[0]
        assert ln.variant_id == ids["SKU-VASE"][1]["Red"]
        assert ln.options == [{"name": "Color", "value": "Red"}, {"name": "Engraving", "value": "Ann & Bo"}]
        farm.route_order(db, o.id, force=True)
        assert f.sent[-1][2] is None          # it is sliced in red already


def test_several_filaments_say_which_slot_is_the_ordered_color():
    from types import SimpleNamespace as N
    from app.services.skus import color_overrides
    v = N(material=None, color_hex="0000FF")
    slots = [{"slot_id": 1, "type": "PLA", "color": "#FFFFFF"}, {"slot_id": 3, "type": "PLA", "color": "#FF0000"}]
    body, white = N(follows_variant=True, material="PLA", color_hex=None, slot=1), N(follows_variant=False, material="PLA", color_hex="#FFFFFF", slot=2)
    got = color_overrides(N(filaments=[body, white]), v, slots)
    assert [(x["slot_id"], x["color"]) for x in got] == [(1, "#FFFFFF"), (3, "#0000FF")]
    assert color_overrides(N(filaments=[]), v, slots) is None
    assert color_overrides(N(filaments=[body]), None, slots) is None


def test_a_personalized_product_waits_for_its_own_file(rig):
    from app.db import session_scope
    from app.models import Order, Product
    from app.services import farm, shop
    c, f, ids = rig
    pid = ids["SKU-VASE"][0]
    assert c.patch(f"/api/products/{pid}", json={"personalized": True}).json()["personalized"] is True
    with session_scope() as db:
        o = shop.upsert_order(db, _woo(81003, "SKU-VASE", [{"key": "Engraving", "value": "Ann"}], status="processing"))
        oid, lid = o.id, o.lines[0].id
        out = farm.route_order(db, oid)
        assert out["jobs"] == 0 and "own print file (Engraving: Ann)" in out["problems"][0]
    r = c.put(f"/api/orders/{oid}/lines/{lid}/file", json={"file_id": 55})
    assert r.status_code == 200, r.text
    with session_scope() as db:
        assert farm.route_order(db, oid)["jobs"] == 1 and f.sent[-1][0] == "55"
        assert db.get(Order, oid).lines[0].farm_error is None
        db.get(Product, pid).personalized = False
    assert c.put(f"/api/orders/{oid}/lines/{lid}/file", json={"file_id": None}).status_code == 409


def test_what_went_out_is_never_sent_twice(rig, monkeypatch):
    from app.db import session_scope
    from app.models import Order
    from app.services import farm, shop, skus
    c, f, ids = rig
    with session_scope() as db:
        skus.save_alias(db, "HALF-SET", [{"sku": "SKU-VASE"}, {"sku": "SKU-LID"}])
        oid = shop.upsert_order(db, _woo(81004, "HALF-SET", status="processing")).id
    real = f.submit_job

    def second_fails(file_ref=None, **kw):
        if file_ref == "701":
            raise RuntimeError("the farm is busy")
        return real(file_ref=file_ref, **kw)
    monkeypatch.setattr(f, "submit_job", second_fails)
    with session_scope() as db:
        farm.route_order(db, oid)
        ln = db.get(Order, oid).lines[0]
        assert len(ln.farm_job_ids) == 1 and "1 went to the farm, then: the farm is busy" in ln.farm_error
        sent = len(f.sent)
        farm.route_order(db, oid)
        assert len(f.sent) == sent


def test_an_order_in_no_store(rig):
    from app.db import session_scope
    from app.models import Order
    c, f, ids = rig
    body = {"customer": {"first_name": "Cy"}, "total": 12.5, "lines": [
        {"sku": "SKU-VASE-RED", "quantity": 2, "options": [{"name": "Engraving", "value": "Hi"}]},
        {"product_id": ids["SKU-LID"][0], "variant_id": ids["SKU-LID"][1]["Blue"]}]}
    r = c.post("/api/orders", json=body)
    assert r.status_code == 200, r.text
    o = next(x for x in c.get("/api/orders").json() if x["id"] == r.json()["order_id"])
    assert o["number"].startswith("H-") and o["store"] == "Made here" and o["status"] == "on-hold" and o["store_url"] is None
    assert o["lines"][0]["options"] == [{"name": "Engraving", "value": "Hi"}] and o["lines"][1]["sku"] == "SKU-LID-BLUE"
    assert c.post(f"/api/orders/{o['id']}/status", json={"status": "processing"}).json()["status"] == "processing"
    assert c.post(f"/api/orders/{o['id']}/ship", json={}).status_code == 200
    with session_scope() as db:
        assert db.get(Order, o["id"]).status == "completed"
    assert c.post("/api/orders", json={**body, "lines": [{"sku": "NOPE"}]}).status_code == 400
    assert c.post(f"/api/orders/{o['id']}/send-invoice").status_code == 400


def test_without_woo_the_models_page_orders_here(rig):
    from app.db import session_scope
    from app.models import Product
    c, f, ids = rig
    with session_scope() as db:
        mid = db.get(Product, ids["SKU-VASE"][0]).model_id
    r = c.post(f"/api/models/{mid}/order", json={"customer": {"last_name": "Dee"}, "total": 5, "variant_id": ids["SKU-VASE"][1]["Blue"], "send_invoice": False})
    assert r.status_code == 200 and r.json()["number"].startswith("H-"), r.text


def test_etsy_and_shopify_options():
    from app.services import stores
    t = {"transaction_id": 1, "title": "Sign", "variations": [{"formatted_name": "Color", "formatted_value": "Blue"},
                                                              {"formatted_name": "Personalization", "formatted_value": "Ann &quot;A&quot;"}]}
    li = stores.normalize_etsy({"receipt_id": 5, "transactions": [t]})["lines"][0]
    assert li["options"] == [{"name": "Color", "value": "Blue"}, {"name": "Personalization", "value": 'Ann "A"'}]
    n = {"id": "g", "name": "#1", "lineItems": {"nodes": [{"id": "l", "variantTitle": "Default Title", "customAttributes": [
        {"key": "Text", "value": "Hi"}, {"key": "_id", "value": "7"}]}]}}
    assert stores.normalize_shopify(n)["lines"][0]["options"] == [{"name": "Text", "value": "Hi"}]
