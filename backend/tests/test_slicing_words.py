"""Slicing says what is wrong and what to do about it, with and without a slicer (OPHQ-346)."""
import pytest

from test_slicing import FakeSlicer, _setup_model


@pytest.fixture
def c(env):
    from fastapi.testclient import TestClient
    from app.main import app
    return TestClient(app)


def _none():
    from app.clients.base import ApiError
    raise ApiError("slicer", None, "no slicer service is connected (Connections, Slicer service)")


@pytest.mark.parametrize("said,words", [
    ("Filaments are not compatible with the plate type. Please verify the slicing of all plates in Orca Slicer before uploading. "
     "run found error, return -61, exit...", "Choose another plate"),
    ("Object conflicts were detected when using print-by-object mode.", "too close together for H2C"),
    ("Some objects are located over the boundary of the heated bed.", "edge of H2C's bed"),
    ("a.stl: One object has an empty first layer and can't be printed.", "doesn't touch the bed"),
    ("The input preset file is invalid and can not be parsed.", "printer preset again"),
    ("timed out", "took too long"),
    ("something nobody saw before", "Open it in the slicer on a computer")])
def test_a_failure_in_words(said, words):
    from app.services.slicing import in_words, shown_error
    first, second = in_words(said, "H2C").split("\n")
    assert words in first and second.startswith("The slicer said: ")
    assert "Please verify" not in second and "return -" not in second
    # one from before failures were put in words is read the same way; other texts stay as they are
    assert shown_error("slicing failed: " + said, "H2C") == in_words(said, "H2C")
    assert shown_error("no model file to slice (add an STL or 3MF)", "H2C") == "no model file to slice (add an STL or 3MF)"
    assert shown_error(None, "H2C") is None


def test_a_failed_slice_is_a_sentence_and_keeps_what_was_asked(c, monkeypatch, tmp_path):
    from app import jobs, tasks  # noqa: F401  (registers the handlers)
    from app.db import session_scope
    from app.models import SliceResult
    from app.services import slicing
    fake = FakeSlicer(tmp_path)
    fake.slice = lambda paths, spec: {"ok": False, "id": "x", "error": "Filaments are not compatible with the plate type.", "log_tail": ""}
    monkeypatch.setattr(slicing, "client", lambda: fake)
    mid = _setup_model(c, "Wrong plate", "w1")
    pid = c.post("/api/printer-profiles", json={"name": "Words", "machine_preset": "Bambu Lab H2D 0.4 nozzle"}).json()["id"]
    job = c.post(f"/api/models/{mid}/slice", json={"profile_id": pid, "copies": 3}).json()["job"]
    while jobs.run_one():
        pass
    j = c.get(f"/api/jobs/{job}").json()
    assert j["state"] == "failed" and "build plate set for Words" in j["error"].split("\n")[0]
    p = next(x for x in c.get(f"/api/models/{mid}/slicing").json()["printers"] if x["profile_id"] == pid)
    assert p["state"] == "failed" and p["error"].startswith("The model's filament can't be printed on the build plate set for Words.")
    x = next(x for x in c.get("/api/slicing/problems").json()["items"] if x["model_id"] == mid)
    assert "\n" not in x["message"] and x["details"][0].startswith("The slicer said: ")
    with session_scope() as db:         # slicing it again asks for the same three copies
        assert db.get(SliceResult, p["id"]).spec["_opts"]["copies"] == 3
    # a printer turned off for slicing is left alone
    c.patch(f"/api/printer-profiles/{pid}", json={"active": False})
    assert c.post("/api/slicing/reslice", json={"states": ["failed"], "profile_id": pid}).json()["queued"] == 0


def test_a_model_deleted_before_its_turn_is_no_failure(c, monkeypatch, tmp_path):
    from app import jobs, tasks  # noqa: F401  (registers the handlers)
    from app.db import session_scope
    from app.models import Model
    from app.services import slicing
    monkeypatch.setattr(slicing, "client", lambda: FakeSlicer(tmp_path))
    mid = _setup_model(c, "Gone soon", "g1")
    pid = c.post("/api/printer-profiles", json={"name": "Gone", "machine_preset": "Bambu Lab H2D 0.4 nozzle"}).json()["id"]
    job = c.post(f"/api/models/{mid}/slice", json={"profile_id": pid}).json()["job"]
    with session_scope() as db:
        db.delete(db.get(Model, mid))
    while jobs.run_one():
        pass
    j = c.get(f"/api/jobs/{job}").json()
    assert j["state"] == "done" and "gone" in j["result"]["skipped"]


def test_without_a_slicer_a_printer_still_prints_sliced_files(c, monkeypatch, tmp_path):
    """No slicer service: nothing pretends to slice, and a printer can be added for files sliced elsewhere."""
    from app.services import slicing
    monkeypatch.setattr(slicing, "client", _none)
    mid = _setup_model(c, "Sliced at home", "h1")
    r = c.post("/api/printer-profiles", json={"name": "At home", "machine_preset": "", "dispatch": "farm", "farm_printer": "At home"})
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    r = c.post(f"/api/models/{mid}/slice", json={"profile_id": pid})
    assert r.status_code == 400 and "upload a file that is sliced already" in r.json()["detail"] and "HUB_" not in r.json()["detail"]
    for path, body in (("/api/slicing/slice-all", {"profile_id": pid}), ("/api/slicing/reslice", {}), ("/api/models/bulk-slice", {"model_ids": [mid], "profile_ids": [pid]})):
        assert c.post(path, json=body).status_code == 400
    up = c.post(f"/api/models/{mid}/printers/{pid}/upload", files={"file": ("part.bgcode", b"GCDE" + b"x" * 50)})
    assert up.status_code == 200, up.text
    p = next(x for x in c.get(f"/api/models/{mid}/slicing").json()["printers"] if x["profile_id"] == pid)
    assert p["state"] == "approved" and p["locked"]
    # a slicer arrives: the printer says what it still needs, and a new one needs its preset at once
    monkeypatch.setattr(slicing, "client", lambda: FakeSlicer(tmp_path))
    from app import jobs, tasks  # noqa: F401  (registers the handlers)
    job = c.post(f"/api/models/{mid}/slice", json={"profile_id": pid}).json()["job"]
    while jobs.run_one():
        pass
    assert "choose it under Slicing, Printer profiles" in c.get(f"/api/jobs/{job}").json()["result"]["skipped"]
    assert c.post("/api/printer-profiles", json={"name": "New", "machine_preset": ""}).status_code == 400
    assert c.patch(f"/api/printer-profiles/{pid}", json={"machine_preset": "Bambu Lab H2D 0.4 nozzle"}).status_code == 200


def test_a_missing_printer_names_the_page_that_is_there(c, monkeypatch, tmp_path):
    from app.services import slicing
    monkeypatch.setattr(slicing, "client", lambda: FakeSlicer(tmp_path))
    monkeypatch.setattr(slicing, "default_profile", lambda db: None)
    mid = _setup_model(c, "No printer", "n1")
    r = c.post(f"/api/models/{mid}/slice", json={})
    assert r.status_code == 400 and r.json()["detail"].endswith("add one under Slicing, Printer profiles")


def test_the_phone_slices_for_the_plate_on_the_printer():
    from app.services.phone_slicing import Choices, orca_printer
    std = lambda name, **more: {"id": name, "source": "standard", "name": name, **more}  # noqa: E731
    H2D, MK = "Bambu Lab H2D 0.4 nozzle", "Prusa MK4S 0.4 nozzle"
    listing = {"standard": {"printer": [std(H2D), std(MK)],
                            "process": [std("0.20mm Standard @BBL H2D", compatible_printers=[H2D]), std("0.20mm STRUCTURAL @MK4S 0.4", compatible_printers=[MK])],
                            "filament": [std("Bambu ABS @BBL H2D", filament_type="ABS", compatible_printers=[H2D]),
                                         std("Bambu PLA Basic @BBL H2D", filament_type="PLA", compatible_printers=[H2D]),
                                         std("Bambu PLA Basic @System", filament_type="PLA", compatible_printers=[MK]),
                                         std("Generic PLA @Prusa MK4S", filament_type="PLA", compatible_printers=[MK])]}}
    h2d = {"id": 1, "name": "H2D", "model": "H2D", "family": "bambu", "installed_plate": "Supertack Plate"}
    req = Choices(h2d, 0.4, listing, None, []).request(None)
    assert req["bed_type"] == "Supertack Plate" and req["filament_preset"]["id"] == "Bambu PLA Basic @BBL H2D"
    assert "bed_type" not in Choices({**h2d, "installed_plate": None}, 0.4, listing, None, []).request(None)
    mk = {"id": 2, "name": "MK4S", "model": None, "family": "prusalink", "installed_plate": "Supertack Plate"}
    req = Choices(mk, 0.4, listing, None, []).request(None)
    assert "bed_type" not in req and req["filament_preset"]["id"] == "Generic PLA @Prusa MK4S"
    assert orca_printer({"name": "MINI", "family": "prusalink"}) == "Prusa MINI 0.4 nozzle"
    assert orca_printer({"name": "x", "model": "Prusa CORE One L", "family": "prusalink"}) == "Prusa CORE One L 0.4 nozzle"
    assert orca_printer({"name": "x", "model": "Voron Trident 250", "family": "klipper"}) == "Voron Trident 250 0.4 nozzle"


def test_a_printer_profile_name_that_is_taken_says_so(c):
    mine = {"engine": "orca", "machine_preset": "Bambu Lab H2D 0.4 nozzle"}
    one, two = (c.post("/api/printer-profiles", json={"name": n, **mine}).json()["id"] for n in ("Name A", "Name B"))
    try:
        said = "there is already a printer profile named Name A"
        r = c.post("/api/printer-profiles", json={"name": " Name A ", **mine})
        assert (r.status_code, r.json()["detail"]) == (409, said)
        r = c.patch(f"/api/printer-profiles/{two}", json={"name": "Name A"})
        assert (r.status_code, r.json()["detail"]) == (409, said)
        assert c.patch(f"/api/printer-profiles/{one}", json={"name": "Name A"}).status_code == 200
    finally:
        for pid in (one, two):
            c.delete(f"/api/printer-profiles/{pid}")
