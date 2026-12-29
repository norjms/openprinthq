"""Finished pieces on the shelf, and held jobs when there are too few (services/shelf.py)."""
from itertools import count

import pytest
from fastapi.testclient import TestClient

_n = count(1)


class Farm:
    can_hold = True

    def __init__(self):
        self.sent, self.ids = [], count(7000 + next(_n) * 100)

    def has(self, what):
        return what != "held" or self.can_hold

    def submit_job(self, file_ref=None, quantity=1, job_name=None, held=False, filaments=None):
        if job_name and "breaks" in job_name:
            raise RuntimeError("the farm said no")
        jid = next(self.ids)
        self.sent.append({"id": jid, "name": job_name, "held": held, "quantity": quantity, "filaments": filaments})
        return {"job_ids": [jid]}


@pytest.fixture
def fake(env, monkeypatch):
    from app.db import session_scope
    from app.models import FarmJob, Product, Variant
    from app.services import farm, shop
    with session_scope() as db:          # the tests share a database: only this test's products count
        db.query(Product).update({"shelf_min": 0})
        db.query(Variant).update({"shelf_min": 0})
        db.query(FarmJob).update({"restock": None})
    f = Farm()
    monkeypatch.setattr(farm, "_client", lambda: f)
    monkeypatch.setattr(shop, "ensure_farm_file", lambda file, w, name=None: str(file.id))
    return f


def _product(files=("a.gcode",), colors=(), personalized=False):
    from app.db import session_scope
    from app.models import Model, ModelFile, Product, Variant
    n = f"SH{next(_n)}"
    with session_scope() as db:
        m = Model(code=n, name=f"Shelf {n}", slug=n.lower())
        m.files = [ModelFile(filename=f"{n}-{x}", kind="gcode", sha256=f"{n}{x}", is_print_file=True) for x in files]
        p = Product(sku=n, title=f"Shelf {n}", personalized=personalized, color_mode="options" if colors else "single")
        p.variants = [Variant(sku=f"{n}-{c}", color_name=c, material="PLA") for c in colors]
        m.product = p
        db.add(m)
        db.flush()
        return p.id, [v.id for v in p.variants]


def _check():
    from app.db import session_scope
    from app.services import shelf
    with session_scope() as db:
        return shelf.check(db)


def _set(pid, **row):
    from app.main import app
    r = TestClient(app).put(f"/api/products/{pid}/shelf", json={"rows": [row]})
    assert r.status_code == 200, r.text
    _check()
    return _rows(pid)[0]


def _rows(pid):
    from app.main import app
    return TestClient(app).get(f"/api/products/{pid}/shelf").json()["rows"]


def _end(jid, status, started=True):
    from datetime import datetime, timezone
    from app.db import session_scope
    from app.services import farm
    with session_scope() as db:
        at = datetime.now(timezone.utc)
        fj, prev = farm.upsert(db, jid, {"status": status, "printer_name": f"P{jid}", **({"started_at": at, "completed_at": at} if started else {})})
        farm.transition(db, fj, "printing" if started else prev, live=True)


def _plate(jid, how):
    from app.db import session_scope
    from app.models import PlateCheck
    from app.services import farm
    with session_scope() as db:
        c = db.query(PlateCheck).filter_by(external_job_id=str(jid)).one()
        getattr(farm, f"{how}_check")(db, c, "me", *(["spaghetti"] if how == "fail" else []), **({"set_ready": False} if how != "skip" else {}))


def test_too_few_adds_held_jobs_once(fake):
    pid, _ = _product()
    row = _set(pid, count=1, minimum=3)
    assert [(j["held"], j["quantity"]) for j in fake.sent] == [(True, 1), (True, 1)]
    assert (row["count"], row["minimum"], row["coming"]) == (1, 3, 2)
    _check()
    _check()
    assert len(fake.sent) == 2


def test_nothing_happens_without_a_lowest_stock(fake):
    pid, _ = _product()
    assert _set(pid, count=0)["coming"] == 0 and not fake.sent


def test_a_piece_counts_once_its_plate_is_passed_and_a_failed_one_is_queued_again(fake):
    pid, _ = _product()
    _set(pid, minimum=2)
    a, b = (j["id"] for j in fake.sent)
    _end(a, "completed")
    _end(b, "completed")
    _check()
    assert (_rows(pid)[0]["count"], len(fake.sent)) == (0, 2)       # nobody has looked at the plates yet
    _plate(a, "pass")
    _plate(b, "fail")
    _check()
    _check()
    row = _rows(pid)[0]
    assert (row["count"], row["coming"], len(fake.sent)) == (1, 1, 3)


def test_a_reprint_from_the_plate_check_makes_the_same_piece(fake):
    from app.db import session_scope
    from app.models import FarmJob
    from app.services import farm
    pid, _ = _product()
    _set(pid, minimum=1)
    a = fake.sent[0]["id"]
    _end(a, "failed")
    with session_scope() as db:
        farm.relink_reprint(db, db.query(FarmJob).filter_by(external_id=str(a)).one(), 99001)
    _plate(a, "fail")
    _check()
    assert (len(fake.sent), _rows(pid)[0]["coming"]) == (1, 1)
    _end(99001, "completed")
    _plate(99001, "skip")
    _check()
    assert _rows(pid)[0]["count"] == 1


def test_taking_one_out_of_the_queue_means_no_until_the_numbers_change(fake):
    pid, _ = _product()
    _set(pid, minimum=1)
    _end(fake.sent[0]["id"], "cancelled", started=False)
    _check()
    _check()
    assert len(fake.sent) == 1 and _rows(pid)[0]["declined"] is True
    row = _set(pid, minimum=2)
    assert len(fake.sent) == 3 and row["declined"] is False


def test_a_piece_of_two_files_needs_both(fake):
    pid, _ = _product(files=("lid.gcode", "box.gcode"))
    _set(pid, minimum=1)
    lid, box = (j["id"] for j in fake.sent)
    _end(lid, "completed")
    _plate(lid, "pass")
    _check()
    assert (_rows(pid)[0]["count"], len(fake.sent)) == (0, 2)
    _end(box, "completed")
    _plate(box, "pass")
    _check()
    assert _rows(pid)[0]["count"] == 1


def test_each_color_has_its_own_count(fake):
    pid, (red, blue) = _product(colors=("Red", "Blue"))
    _set(pid, variant_id=blue, minimum=1)
    assert len(fake.sent) == 1 and "-Blue" in fake.sent[0]["name"]
    assert {r["variant_id"]: r["coming"] for r in _rows(pid)} == {red: 0, blue: 1}


def test_a_farm_that_cannot_hold_jobs_gets_none(fake):
    fake.can_hold = False
    pid, _ = _product()
    assert "can't hold jobs" in _set(pid, minimum=1)["problem"] and not fake.sent


@pytest.mark.parametrize("what,why", [({"files": ()}, "no print-ready file"), ({"personalized": True}, "made for each buyer"),
                                      ({"files": ("breaks.gcode",)}, "the farm said no")])
def test_the_product_says_why_nothing_was_queued_and_others_go_on(fake, what, why):
    bad, _ = _product(**what)
    row = _set(bad, minimum=1)
    assert why in row["problem"] and not fake.sent
    good, _ = _product()
    _set(good, minimum=1)
    assert len(fake.sent) == 1


def test_wrong_numbers_and_colors_are_refused(fake):
    from app.main import app
    c = TestClient(app)
    pid, _ = _product()
    assert c.put(f"/api/products/{pid}/shelf", json={"rows": [{"count": -1}]}).status_code == 400
    assert c.put(f"/api/products/{pid}/shelf", json={"rows": [{"variant_id": 999999, "count": 1}]}).status_code == 400
    assert c.get("/api/products/999999/shelf").status_code == 404
