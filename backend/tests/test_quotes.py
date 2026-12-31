"""Instant quotes: upload through the store's key, slice, price, order, review, farm."""
from tests.test_slicing import FakeSlicer

STL = b"solid t\n" + b"facet normal 0 0 1\n" * 10 + b"endsolid t\n"


def test_quote_flow(env, monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    from app.main import app
    from app.db import session_scope
    from app.jobs import HANDLERS
    from app.models import Job, Quote, PrinterProfile, OrderLine
    from app.services import slicing, quotes, shop, farm
    from app import tasks  # noqa: F401
    fake = FakeSlicer(tmp_path)
    monkeypatch.setattr(slicing, "client", lambda: fake)
    c = TestClient(app)
    with session_scope() as db:
        has_default = slicing.default_profile(db) is not None
    if not has_default:
        assert c.post("/api/printer-profiles", json={"name": "QH2D", "engine": "orca", "machine_preset": "Bambu Lab H2D 0.4 nozzle",
                                                     "is_default": True, "hourly_rate": 0.5}).status_code == 200
    # switched off: refused
    r = c.post("/api/store/quotes", files={"file": ("part.stl", STL)})
    assert r.status_code == 403
    s = c.put("/api/quotes/settings", json={"enabled": True, "markup": 2, "setup_fee": 3, "minimum": 10,
                                            "materials": [{"label": "PLA", "material": "PLA", "price_per_kg": 20,
                                                           "colours": [{"name": "Black", "hex": "#000000"}]},
                                                          {"label": "PETG", "material": "PETG", "price_per_kg": 30,
                                                           "colours": [{"name": "Blue", "hex": "#0000FF"}]}]})
    assert s.status_code == 200, s.text
    assert c.post("/api/store/quotes", files={"file": ("part.exe", STL)}).status_code == 400
    r = c.post("/api/store/quotes", files={"file": ("part.stl", STL)}, data={"customer_ip": "203.0.113.9"})
    assert r.status_code == 200, r.text
    tok = r.json()["token"]
    assert r.json()["status"] == "slicing"
    with session_scope() as db:
        j = db.query(Job).filter(Job.kind == "quote.slice").order_by(Job.id.desc()).first()
        out = HANDLERS["quote.slice"](db, j)
        assert out.get("ready"), out
    q = c.get(f"/api/store/quotes/{tok}").json()
    assert q["status"] == "ready" and "grams" in q["options"][0] and q["previews"]
    pla = next(o for o in q["options"] if o["key"] == "pla")
    with session_scope() as db:
        prof = db.get(PrinterProfile, db.query(Quote).filter_by(token=tok).one().printer_profile_id)
        rate = prof.hourly_rate if prof.hourly_rate is not None else 0
    # 42 g PLA at 20/kg = 0.84, 1 h machine; markup 2
    assert pla["unit_price"] == round((0.84 + rate) * 2, 2)
    r = c.post(f"/api/store/quotes/{tok}/choose", json={"material": "petg", "colour": "Blue", "quantity": 4}).json()
    unit = r["choice"]["unit_price"]
    assert r["choice"]["total"] == round(max(10, unit * 4 + 3), 2)
    assert c.post(f"/api/store/quotes/{tok}/choose", json={"material": "petg", "colour": "Pink"}).status_code == 400
    assert c.get(f"/api/store/quotes/{tok}/preview/{q['previews'][0].split('/')[-1]}").status_code == 200
    assert "material_cost" not in str(r)                      # no costs leak to the store

    # the paid order arrives with the quote on its line: waits for review, not routed
    calls = []

    class W:
        def upload_file(self, path, name):
            calls.append(("upload", name))
            return {"uuid": "wt-q-file"}

        def submit_job(self, **kw):
            calls.append(("submit", kw))
            return {"job_ids": [5501]}
    monkeypatch.setattr(farm, "_client", lambda: W())
    with session_scope() as db:
        from app.kv import set_setting
        set_setting(db, "order_routing", "hub")
        o = shop.upsert_order(db, {"id": 9901, "number": "9901", "status": "processing", "total": "20",
                                   "line_items": [{"id": 77, "sku": "AP-CUSTOM", "name": "Custom 3D print", "quantity": 1,
                                                   "meta_data": [{"key": "_artisan_quote", "value": tok}]}]})
        db.flush()
        qrow = db.query(Quote).filter_by(token=tok).one()
        assert qrow.status == "ordered" and qrow.order_id == o.id
        assert farm.route_order(db, o.id)["problems"] == []      # the quote line isn't treated as an unknown SKU
        qid, oid = qrow.id, o.id
    item = next(x for x in c.get("/api/orders").json() if x["id"] == oid)["lines"][0]      # the order's item names its quote
    assert (item["quote"]["id"], item["quote"]["status"], item["model_id"]) == (qid, "ordered", None)
    assert c.get(f"/api/mobile/v1/orders/{oid}").json()["lines"][0]["quote"]["id"] == qid
    lst = c.get("/api/quotes").json()
    assert [x["id"] for x in lst["waiting"]] == [qid] and lst["waiting"][0]["breakdown"]["material_cost"] is not None
    assert c.post(f"/api/quotes/{qid}/refuse", json={"reason": ""}).status_code == 400
    assert c.post(f"/api/quotes/{qid}/approve").json()["status"] == "approved"
    with session_scope() as db:
        j = db.query(Job).filter(Job.kind == "quote.produce").order_by(Job.id.desc()).first()
        out = HANDLERS["quote.produce"](db, j)
        assert out["jobs"] == [5501]
        assert calls[-1][1]["file_ref"] == "wt-q-file" and calls[-1][1]["quantity"] == 4
        assert fake.spec["filament_overrides"][0]["filament_colour"] == ["#0000FF"]
        ln = db.query(OrderLine).filter_by(woo_line_id=77).one()
        assert ln.farm_job_ids == [5501] and ln.order.routed_at is not None
        set_setting(db, "order_routing", "shim")
    assert c.post(f"/api/quotes/{qid}/approve").status_code == 400


# ---------- the quote, its cart and its order ----------

import json  # noqa: E402
import secrets as _s  # noqa: E402

import pytest  # noqa: E402


@pytest.fixture
def counter(env, monkeypatch, tmp_path):
    """A hub that offers quotes, with a pretend slicer and farm, and the order a store sends when one is paid."""
    from fastapi.testclient import TestClient
    from app import tasks  # noqa: F401
    from app.db import session_scope
    from app.jobs import HANDLERS
    from app.kv import setting, set_setting
    from app.main import app
    from app.models import Job, Quote
    from app.services import farm, shop, slicing
    monkeypatch.setattr(slicing, "client", lambda: FakeSlicer(tmp_path))
    c = TestClient(app)
    with session_scope() as db:
        has_default = slicing.default_profile(db) is not None
        kept = setting(db, "quote_settings")
    if not has_default:
        c.post("/api/printer-profiles", json={"name": "QC", "engine": "orca", "machine_preset": "Bambu Lab H2D 0.4 nozzle", "is_default": True})
    c.put("/api/quotes/settings", json={"enabled": True, "markup": 2, "setup_fee": 3, "minimum": 5, "max_quantity": 50, "max_per_hour": 100, "materials": [
        {"label": "PLA", "material": "PLA", "price_per_kg": 20, "colours": [{"name": "Black", "hex": "#000000"}, {"name": "Red", "hex": "#FF0000"}]}]})

    class Farm:
        sent, refused = [], 0

        def upload_file(self, path, name):
            return {"uuid": name}

        def submit_job(self, **kw):
            if Farm.refused:
                Farm.refused -= 1
                raise RuntimeError("the farm is off")
            Farm.sent.append(kw)
            return {"job_ids": [8_000_000 + len(Farm.sent)]}
    Farm.sent, Farm.refused = [], 0
    monkeypatch.setattr(farm, "_client", lambda: Farm())

    class Counter:
        hub, farm = c, Farm
        orders = []

        def quote(self, n=1, colour="Black"):
            tok = c.post("/api/store/quotes", files={"file": ("part.stl", STL)}).json()["token"]
            with session_scope() as db:
                HANDLERS["quote.slice"](db, db.query(Job).filter(Job.kind == "quote.slice").order_by(Job.id.desc()).first())
            q = self.choose(tok, n, colour)
            return tok, q["choice"]

        def choose(self, tok, n, colour="Black"):
            return c.post(f"/api/store/quotes/{tok}/choose", json={"material": "pla", "colour": colour, "quantity": n}).json()

        def order(self, tok, choice, status="processing", oid=None, more=(), new_form=True, lines=()):
            oid = oid or 6_000_000 + _s.randbelow(10**6)
            meta = [{"key": "_artisan_quote", "value": tok}, {"key": "Pieces", "value": str(choice["quantity"])}]
            if new_form:
                meta.append({"key": "_artisan_quote_choice", "value": json.dumps({k: choice[k] for k in ("material", "colour", "quantity", "total")})})
            raw = {"id": oid, "number": str(oid), "status": status, "total": "1", "line_items": [
                {"id": oid * 10, "name": "Custom 3D print", "quantity": 1, "total": str(choice["total"]), "meta_data": meta}, *lines]}
            with session_scope() as db:
                self.orders.append(shop.upsert_order(db, raw).id)
            return raw

        def again(self, raw, **change):
            with session_scope() as db:
                shop.upsert_order(db, {**raw, **change})

        def row(self, tok):
            with session_scope() as db:
                q = db.query(Quote).filter_by(token=tok).one()
                db.expunge(q)
                return q

        def produce(self, tok):
            """The worker's go at the approved quote."""
            from app import jobs
            with session_scope() as db:
                qid = db.query(Quote).filter_by(token=tok).one().id
                j = db.query(Job).filter(Job.kind == "quote.produce", Job.ref == f"quote:{qid}", Job.state == "queued").one()
                db.query(Job).filter(Job.id != j.id, Job.state == "queued").delete()
                j.attempts, jid = j.max_attempts - 1, j.id
            assert jobs.run_one()
            with session_scope() as db:
                return db.get(Job, jid).state
    monkeypatch.setattr(Counter, "orders", [])
    yield Counter()
    from app.models import Order
    with session_scope() as db:
        for o in db.query(Order).filter(Order.id.in_(Counter.orders)):
            db.delete(o)
        set_setting(db, "quote_settings", kept)


def test_what_was_paid_for_is_what_is_printed(counter):
    tok, one = counter.quote(1)
    fifty = counter.choose(tok, 50, "Red")["choice"]             # changed in another tab, after it went into the cart
    assert fifty["total"] > one["total"]
    counter.order(tok, one)
    q = counter.row(tok)
    assert (q.status, q.quantity, q.colour, q.total, q.breakdown["paid"]) == ("ordered", 1, "Black", one["total"], one["total"])
    tok, three = counter.quote(3)                                # a store whose form is from before this
    counter.choose(tok, 40)
    counter.order(tok, three, new_form=False)
    q = counter.row(tok)
    assert (q.quantity, q.total, q.breakdown["paid"]) == (3, three["total"], three["total"])


def test_a_canceled_or_refunded_order_takes_its_quote_with_it(counter):
    tok, choice = counter.quote()
    raw = counter.order(tok, choice)
    counter.again(raw, status="refunded")
    q = counter.row(tok)
    assert q.status == "canceled" and "refunded" in q.review_note
    assert counter.hub.post(f"/api/quotes/{q.id}/approve").status_code == 400
    assert q.id not in [x["id"] for x in counter.hub.get("/api/quotes").json()["waiting"]]
    counter.again(raw, status="processing")                      # taken up again in the store
    assert counter.row(tok).status == "ordered"
    # Approved already, and only this item is paid back
    counter.hub.post(f"/api/quotes/{q.id}/approve")
    counter.again(raw, line_items=[])
    assert counter.row(tok).status == "canceled"


def test_an_approved_quote_that_does_not_reach_the_farm_says_so(counter):
    from app.db import session_scope
    from app.models import Alert
    tok, choice = counter.quote(2)
    counter.order(tok, choice)
    qid = counter.row(tok).id
    counter.farm.refused = 1
    assert counter.hub.post(f"/api/quotes/{qid}/approve").status_code == 200
    assert counter.produce(tok) == "failed"
    q = counter.row(tok)
    assert q.status == "ordered" and "the farm is off" in q.error
    assert qid in [x["id"] for x in counter.hub.get("/api/quotes").json()["waiting"]]
    with session_scope() as db:
        assert db.query(Alert).filter(Alert.ref == f"alert:quote-sent:{qid}").count() == 1
    assert counter.hub.post(f"/api/quotes/{qid}/approve").json()["error"] is None        # and it can be sent again
    assert counter.produce(tok) == "done" and counter.row(tok).status == "approved" and counter.farm.sent[-1]["quantity"] == 2


def test_a_quote_that_ran_out(counter):
    from datetime import timedelta
    from app.db import session_scope
    from app.models import Quote
    from app.services import quotes
    late = lambda tok: db.query(Quote).filter_by(token=tok).one()
    paid, choice = counter.quote()
    slow, slow_choice = counter.quote()
    raw = counter.order(slow, slow_choice, status="pending")     # a bank transfer takes days
    with session_scope() as db:
        assert late(slow).expires_at.replace(tzinfo=None) > (quotes.now() + timedelta(days=20)).replace(tzinfo=None)
        late(paid).expires_at = quotes.now() - timedelta(minutes=1)
    assert counter.hub.get(f"/api/store/quotes/{paid}").json()["status"] == "expired"     # the store takes it out of the cart
    with session_scope() as db:
        quotes.expire(db)
    counter.order(paid, choice)                                  # paid all the same: said, and never printed from nothing
    q = counter.row(paid)
    assert q.status == "ordered" and "file is gone" in q.error
    assert "file is gone" in counter.hub.post(f"/api/quotes/{q.id}/approve").json()["detail"]
    counter.again(raw, status="processing")
    q = counter.row(slow)
    assert q.status == "ordered" and q.error is None and counter.hub.post(f"/api/quotes/{q.id}/approve").status_code == 200


def test_refusing_one_item_leaves_the_rest_of_the_order(counter, monkeypatch):
    from app import clients
    from app.db import session_scope
    from app.services import quotes
    did = []

    class Woo:
        def add_order_note(self, oid, note, customer_note=False):
            did.append("note")

        def update_order(self, oid, data):
            did.append(data["status"])
    monkeypatch.setattr(clients, "woo", Woo)
    for lines, want in (([], ["note", "on-hold"]), ([{"id": 1, "sku": "X", "name": "Other", "quantity": 1}], ["note"])):
        tok, choice = counter.quote()
        raw = counter.order(tok, choice, lines=lines)
        q = counter.row(tok)
        counter.hub.post(f"/api/quotes/{q.id}/refuse", json={"reason": "Too thin"})
        did.clear()
        with session_scope() as db:
            quotes.refuse_note(db, q.id, raw["id"])
        assert did == want


def test_quotes_without_a_store_answer_in_words(counter):
    from app.db import session_scope
    from app.models import Setting
    with session_scope() as db:
        db.query(Setting).filter_by(key="shop_currency").delete()       # another test's store said it
    r = counter.hub.post("/api/quotes/store", json={"open": True})
    assert r.status_code == 409 and "not connected" in r.json()["detail"]
    assert counter.hub.put("/api/quotes/settings", json={"currency": "eur"}).json()["currency"] == "EUR"
    assert counter.hub.get("/api/me").json()["currency"] == "EUR"
    assert counter.hub.put("/api/quotes/settings", json={"currency": "euro"}).status_code == 400
    f = counter.hub.post("/api/quotes/form").json()
    assert f["filename"].endswith(".php") and "artisan_quote" in f["content"]
