"""Grams per filament on a finished job, use by color, words on jobs, what licenses cost, and the price calculator."""
from datetime import date, datetime, timedelta, timezone

import pytest

from tests.test_slicing import FakeSlicer

STL = b"solid t\n" + b"facet normal 0 0 1\n" * 10 + b"endsolid t\n"


@pytest.fixture
def jobs(env):
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import FarmJob
    now = datetime.now(timezone.utc)
    two = [{"type": "PLA", "color": "ffffff", "g": 60.0, "name": "Bambu PLA Basic"}, {"type": "PETG", "color": "000000", "g": 20.0}]
    with session_scope() as db:
        for x in db.query(FarmJob).all():
            db.delete(x)
        db.flush()
        set_setting(db, "material_prices", {"PLA": 20, "PETG": 30})
        set_setting(db, "printer_hourly_rate", 0)

        def mk(ext, status, **kw):
            j = FarmJob(external_id=ext, name=ext, status=status, printer_name="H2D", filament_g=80, material="PLA",
                        est_time_s=3600, started_at=now - timedelta(hours=3), completed_at=now - timedelta(hours=2), **kw)
            db.add(j)
            db.flush()
            return j.id
        ids = {"two": mk("two", "completed", fil_plan=two), "scale": mk("scale", "completed", fil_plan=two, used_g=100, used_source="weighed"),
               "half": mk("half", "failed", fil_plan=two, progress=50), "plain": mk("plain", "completed"),
               "never": mk("never", "cancelled", progress=0, fil_plan=two)}
        db.query(FarmJob).filter(FarmJob.external_id == "never").update({"started_at": None})
    yield ids
    with session_scope() as db:
        db.query(FarmJob).delete()
        set_setting(db, "printer_hourly_rate", None)


@pytest.fixture
def c(env):
    from fastapi.testclient import TestClient

    from app.main import app
    return TestClient(app)


def test_grams_per_filament_and_by_color(jobs, c):
    r = c.get("/api/reports/prints?days=7").json()
    by = {p["name"]: p for p in r["prints"]}
    assert set(by) == {"two", "scale", "half", "plain"}
    assert [(f["type"], f["g"]) for f in by["two"]["filaments"]] == [("PLA", 60.0), ("PETG", 20.0)]
    assert [f["g"] for f in by["scale"]["filaments"]] == [75.0, 25.0]            # the scale's 100 g, split like the file
    assert [f["g"] for f in by["half"]["filaments"]] == [30.0, 10.0]
    assert by["plain"]["filaments"] == [{"type": "PLA", "color": None, "name": None, "g": 80.0}]
    white = next(x for x in r["colors"] if x["color"] == "ffffff")
    assert white == {"type": "PLA", "color": "ffffff", "name": "Bambu PLA Basic", "jobs": 3, "g": 165.0, "failed_g": 30.0, "cost": 3.3}
    text = c.get("/api/reports/prints.csv?days=7").text
    assert "Bambu PLA Basic #ffffff: 60.0 g; PETG #000000: 20.0 g" in text
    assert c.get("/api/reports/colors.csv?days=7").text.splitlines()[0] == "type,color,name,jobs,g,failed_g,cost"


def test_words_on_jobs(jobs, c):
    two = [jobs["two"], jobs["half"]]
    assert c.post("/api/farm/jobs/tags", json={"jobs": two, "add": [" Market  day ", "market day", "Gift"]}).json() == {"changed": 2}
    r = c.get("/api/reports/prints?days=7").json()
    assert [(t["tag"], t["jobs"], t["ok"], t["g"]) for t in r["tags"]] == [("Gift", 2, 1, 120.0), ("Market day", 2, 1, 120.0)]
    c.post("/api/farm/jobs/tags", json={"jobs": two[:1], "remove": ["GIFT"]})
    assert next(p for p in c.get("/api/reports/prints").json()["prints"] if p["name"] == "two")["tags"] == ["Market day"]


def test_the_plan_of_a_file_that_is_gone_stays(jobs):
    from app.db import session_scope
    from app.services.farm import upsert
    with session_scope() as db:
        fj, _ = upsert(db, "two", {"status": "completed", "fil_plan": [{"type": None, "color": None, "g": 80.0}]})
        assert len(fj.fil_plan) == 2


def test_the_engines_filaments_reach_the_plan():
    from app.clients.openprinthq_api import OpenPrintHQClient
    from app.services.farm import fields_private
    item = {"id": 5, "status": "completed", "filament_used_grams": 80, "filament_type": "PLA",
            "filaments": [{"slot_id": 1, "type": "PLA", "color": "#FFFFFFFF", "used_g": 60, "name": "Bambu PLA Basic"}]}
    f = fields_private(OpenPrintHQClient._private(OpenPrintHQClient.__new__(OpenPrintHQClient), item))
    assert f["fil_plan"] == [{"type": "PLA", "color": "ffffffff", "g": 60.0, "name": "Bambu PLA Basic"}]


@pytest.mark.parametrize("price,per,starts,ends,renews,want", [
    (30.4375, "month", 100, None, False, 30), (30.4375, "month", 10, None, False, 10), (365.25, "year", 400, None, False, 30),
    (30.4375, "month", 100, 20, False, 10), (30.4375, "month", 100, 20, True, 30),
    (50, "once", 5, None, False, 50), (50, "once", 90, None, False, 0), (None, "month", 5, None, False, 0)])
def test_what_a_license_cost_in_30_days(price, per, starts, ends, renews, want):
    from app.models import LicenseGrant
    from app.services.reports import grant_cost
    ago = lambda n: date.today() - timedelta(days=n) if n is not None else None  # noqa: E731
    g = LicenseGrant(name="x", price=price, price_per=per, starts_on=ago(starts), expires_on=ago(ends), auto_renews=renews)
    assert grant_cost(g, 30) == pytest.approx(want)


def test_a_license_stands_beside_what_its_models_earn(env, c):
    from app.db import session_scope
    from app.models import Designer
    with session_scope() as db:
        d = Designer(name="Cost Designer", slug="cost-designer")
        db.add(d)
        db.flush()
        did = d.id
    g = c.post(f"/api/designers/{did}/grants", json={"name": "Tier 2", "price": 10, "price_per": "once",
                                                     "starts_on": date.today().isoformat()}).json()
    assert (g["price"], g["price_per"]) == (10, "once")
    assert c.post(f"/api/designers/{did}/grants", json={"name": "x", "price": -1}).status_code == 422
    r = c.get("/api/reports/profit?days=30").json()
    row = next(x for x in r["licenses"] if x["designer"] == "Cost Designer")
    assert (row["cost"], row["left"], row["licenses"]) == (10, -10, "Tier 2") and r["totals"]["license_cost"] >= 10
    assert "Cost Designer,Tier 2,10" in c.get("/api/reports/licenses.csv").text
    c.delete(f"/api/grants/{g['id']}")


def test_the_calculator_prices_a_file_without_the_store(env, c, monkeypatch, tmp_path):
    from app import tasks  # noqa: F401
    from app.db import session_scope
    from app.jobs import HANDLERS
    from app.kv import set_setting, setting
    from app.models import Job
    from app.services import slicing
    monkeypatch.setattr(slicing, "client", lambda: FakeSlicer(tmp_path))
    with session_scope() as db:
        before = setting(db, "quote_settings")
        set_setting(db, "quote_settings", {**(before or {}), "enabled": False})
        has = slicing.default_profile(db) is not None
    if not has:
        c.post("/api/printer-profiles", json={"name": "Calc", "engine": "orca", "machine_preset": "Bambu Lab H2D 0.4 nozzle", "is_default": True})
    assert c.post("/api/quotes/calculate", files={"file": ("part.exe", STL)}).status_code == 400
    q = c.post("/api/quotes/calculate", files={"file": ("part.stl", STL)}).json()
    assert q["status"] == "slicing" and q["materials"] == []
    with session_scope() as db:
        assert HANDLERS["quote.slice"](db, db.query(Job).filter(Job.kind == "quote.slice").order_by(Job.id.desc()).first()).get("ready")
    r = c.get(f"/api/quotes/calculate/{q['id']}").json()
    assert r["status"] == "ready" and {m["material"] for m in r["materials"]} >= {"PLA", "PETG"}
    assert r["materials"][0]["grams"] == 42 and r["markup"] >= 1
    assert q["id"] not in [x["id"] for x in c.get("/api/quotes").json()["quotes"]]
    assert c.get("/api/quotes/calculate/999999").status_code == 404
    with session_scope() as db:
        set_setting(db, "quote_settings", before)
