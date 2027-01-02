"""The phone app's print step, Print again and the check of a slice (routers/mobile_print.py), against a farm that records what
it is asked to do. No printer is involved."""
import copy

import pytest

from app.clients.base import ApiError
from tests.test_mobile_farm import M, Farm, _as, _only, _tray, c  # noqa: F401  (fixture c)

SLICED = {"id": 6, "filename": "two+color.gcode.3mf", "sliced_for_model": "H2C", "print_time_seconds": 3600, "file_hash": "aa"}
STL = {"id": 5, "filename": "hook.stl"}
PLATES = {"plates": [{"index": 1, "name": "Left", "has_thumbnail": True, "print_time_seconds": 600, "filament_used_grams": 10.0,
                      "filaments": [{"slot_id": 1, "type": "PLA", "color": "#D02020", "used_grams": 10.0}]},
                     {"index": 2, "name": "Right", "has_thumbnail": False, "print_time_seconds": 900, "filament_used_grams": 12.5,
                      "filaments": [{"slot_id": 1, "type": "PLA", "color": "#D02020", "used_grams": 2.5}, {"slot_id": 2, "type": "PETG", "color": "#111111", "used_grams": 10.0}]}]}
NEEDS = {"filaments": [{"slot_id": 1, "type": "PLA", "color": "#D02020", "used_grams": 10.0, "used_in_plate": True},
                       {"slot_id": 2, "type": "PETG", "color": "#111111", "used_grams": 0, "used_in_plate": False}]}
AMS = {"connected": True, "state": "IDLE", "ams": [{"id": 0, "ams_type": 3, "tray": [_tray(0, "PLA", "2030C0FF"), _tray(1, "PLA", "D02727FF"), _tray(2, "PETG", "101010FF"), _tray(3)]}]}
LOADED = {"slots": [{"ams_id": 0, "tray_id": i, "extruders": [0, 1], "assignment": a} for i, a in enumerate(
    [None, {"brand": "Bambu Lab", "material": "PLA", "name": "Red", "color": "D02727", "remaining_g": 412.4}, None, None])]}
H2C2 = {"id": 20, "name": "H2C two", "model": "H2C", "connection_type": "bambu", "nozzle_count": 2}
OLD = {"id": 40, "printer_id": 10, "filename": "two+color.gcode.3mf", "print_name": "two color", "content_hash": "aa", "sliced_for_model": "H2C", "plate_id": 2}


class PrintFarm(Farm):
    def __init__(self):
        super().__init__()
        self.printers = [*self.printers, H2C2]
        self.status = {**self.status, 10: {**AMS, "state": "RUNNING", "remaining_time": 95}, 20: AMS}
        self.answers = {"/library/files/6": SLICED, "/library/files/5": STL, "/library/files/6/plates": PLATES, "/library/files/6/filament-requirements": NEEDS,
                        "/archives/40": OLD, "/archives/40/plates": PLATES, "/archives/40/filament-requirements": NEEDS, "/library/files?include_root=false": [SLICED, STL],
                        "/queue/": [{"id": 1, "status": "pending", "printer_id": 10}, {"id": 2, "status": "completed", "printer_id": 20}], "/queue/history": {"items": []},
                        **{f"/printers/{x['id']}/nozzles": {} for x in self.printers}, **{f"/printers/{x['id']}/loaded": LOADED for x in self.printers},
                        "POST /queue/": {"id": 77}}

    def _status(self, pid):
        return copy.deepcopy(self.status[pid])

    def jobs(self):
        return [body for path, body, _ in self.did() if path == "/queue/"]


@pytest.fixture
def farm(env, monkeypatch):
    from app import clients
    from app.routers import mobile_library
    f = PrintFarm()
    monkeypatch.setattr(mobile_library, "farm_client", lambda: f)
    monkeypatch.setattr(clients, "farm", lambda: f)
    return f


def _look(c, path="library/files/6", **params):  # noqa: F811
    r = c.get(f"{M}/{path}/print-options", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _send(c, path="library/files/6", **body):  # noqa: F811
    return c.post(f"{M}/{path}/print", json=body)


def test_everything_about_a_print_on_one_page(c, farm):  # noqa: F811
    d = _look(c)
    assert d["title"] == "two color" and d["any"] == {"can": True, "model": "H2C", "count": 2} and d["may"] == {"queue": True} and d["last"] is None
    assert [(x["index"], x["name"], x["has_picture"], x["time_s"], x["grams"]) for x in d["plates"]] == [(1, "Left", True, 600, 10.0), (2, "Right", False, 900, 12.5)]
    rows = {x["name"]: x for x in d["printers"]}
    assert rows["H2C"]["state"] == "Printing now, 1 h 35 m left. 1 job waits for it." and rows["H2C two"]["state"] == "Free now."
    assert not rows["U1"]["fits"] and rows["U1"]["why"] == "This was sliced for the H2C" and rows["U1"]["state"] is None
    # The free one is picked, and each filament gets the loaded spool nearest to it.
    assert d["printer"] == 20 and [(f["slot"], f["type"], f["grams"], f["pick"], f["can"]) for f in d["filaments"]] == \
        [(1, "PLA", 12.5, "0:1", ["0:0", "0:1"]), (2, "PETG", 10.0, "0:2", ["0:2"])]
    assert d["loaded"][1] == {"key": "0:1", "label": "A2", "type": "PLA", "name": "Bambu Lab PLA Red", "color": "#D02727", "left_g": 412} and len(d["loaded"]) == 3
    assert _look(c, printer_id=10)["printer"] == 10
    anyone = _look(c, any=True)
    assert anyone["printer"] is None and anyone["loaded"] == [] and anyone["filaments"][0]["pick"] is None
    assert c.get(f"{M}/library/files/5/print-options").status_code == 400, "a model is sliced first"
    assert not farm.did(), "looking changes nothing"


def test_a_printer_without_the_nozzle_says_so(c, farm):  # noqa: F811
    farm.answers["/library/files/6"] = {**SLICED, "file_metadata": {"nozzle_diameter": 0.6}}
    farm.answers["/printers/20/nozzles"] = {"nozzles": [{"diameter_mm": 0.4, "extruder_index": 0, "source": "mqtt"}]}
    d = _look(c)
    row = next(x for x in d["printers"] if x["id"] == 20)
    assert row["why"] == "It has no 0.6 mm nozzle, which the PLA was sliced for" and d["printer"] == 10 and d["any"]["can"] is False


def test_one_job_for_each_plate(c, farm):  # noqa: F811
    assert _send(c, printer_id=20).status_code == 400, "which plates?"
    r = _send(c, printer_id=20, plates=[1, 2], copies=2).json()
    assert r["queued"] == 2 and r["printer"] == "H2C two" and r["failed"] == [] and r["copies"] == 2
    assert farm.jobs() == [{"library_file_id": 6, "quantity": 2, "plate_id": n, "printer_id": 20} for n in (1, 2)]
    # Printing now puts each job on top, so the last plate goes first.
    farm.calls.clear()
    _send(c, printer_id=20, plates=[1, 2], now=True)
    assert [(j["plate_id"], j["insert_at_top"]) for j in farm.jobs()] == [(2, True), (1, True)]
    farm.calls.clear()
    assert _send(c, plates=[1], hold=True).json()["any"] == "any H2C"
    assert farm.jobs() == [{"library_file_id": 6, "quantity": 1, "plate_id": 1, "manual_start": True, "target_model": "H2C"}]
    assert _send(c, plates=[3]).status_code == 409 and _send(c, printer_id=9, plates=[1]).status_code == 409
    assert _send(c, printer_id=20, plates=[1], copies=51).status_code == 422


def test_the_spools_somebody_picked(c, farm):  # noqa: F811
    r = _send(c, printer_id=20, plates=[1], spools=[{"slot": 1, "key": "0:0"}])
    assert r.status_code == 200 and farm.jobs()[-1]["ams_mapping"] == [0]
    assert r.json()["spools"] == [{"slot": 1, "label": "A1", "type": "PLA", "name": "PLA Basic", "color": "#2030C0"}]
    r = _send(c, printer_id=20, plates=[1], spools=[{"slot": 1, "key": "0:2"}])
    assert r.status_code == 200 and farm.jobs()[-1]["ams_mapping"] == [2], "another material is theirs to pick"
    assert _send(c, plates=[1], spools=[{"slot": 1, "key": "0:0"}]).status_code == 400, "spools are a printer's"


def test_a_plate_that_could_not_be_queued_is_named(c, farm, monkeypatch):  # noqa: F811
    real = PrintFarm.e

    def e(self, method, path, **kw):
        if method == "POST" and path == "/queue/" and kw["json"]["plate_id"] == 2:
            raise ApiError("openprinthq", 409, '{"detail": "The plate is empty"}')
        return real(self, method, path, **kw)
    monkeypatch.setattr(PrintFarm, "e", e)
    r = _send(c, printer_id=20, plates=[1, 2]).json()
    assert r["queued"] == 1 and r["failed"][0]["plate"] == 2 and "The plate is empty" in r["failed"][0]["why"]
    assert _send(c, printer_id=20, plates=[2]).status_code == 409


def test_an_earlier_print_again(c, farm):  # noqa: F811
    d = _look(c, "prints/40")
    assert d["last"] == {"printer_id": 10, "plates": [2], "copies": 1} and d["printer"] == 10, "its own printer, though it is busy"
    r = _send(c, "prints/40", printer_id=10, plates=[2])
    assert r.status_code == 200 and farm.jobs() == [{"archive_id": 40, "quantity": 1, "plate_id": 2, "printer_id": 10}]


def test_a_printer_that_needs_the_file_prints_again_only_while_it_is_there(c, farm):  # noqa: F811
    gcode = {"id": 7, "filename": "clip.gcode", "file_hash": "bb", "sliced_for_model": "Snapmaker U1"}
    farm.status[9] = {"connected": True, "state": "IDLE"}
    farm.answers.update({"/archives/41": {"id": 41, "printer_id": 9, "filename": "clip.gcode", "content_hash": "bb", "sliced_for_model": "Snapmaker U1"},
                         "/archives/41/filament-requirements": {}, "/library/files?include_root=false": [gcode], "/library/files/7": gcode, "/library/files/7/filament-requirements": {}})
    assert _look(c, "prints/41")["printer"] == 9
    assert _send(c, "prints/41", printer_id=9).status_code == 200 and farm.jobs() == [{"library_file_id": 7, "quantity": 1, "printer_id": 9}]
    # Renamed: the printer's jobs still know it.
    farm.answers["/library/files?include_root=false"] = []
    farm.answers["/queue/history"] = {"items": [{"archive_id": 41, "library_file_id": 7}]}
    assert _look(c, "prints/41")["printer"] == 9
    farm.answers["/library/files/7"] = {**gcode, "file_hash": "cc"}
    d = _look(c, "prints/41")
    assert d["printer"] is None and "not in the library any more" in next(x for x in d["printers"] if x["id"] == 9)["why"]
    assert _send(c, "prints/41", printer_id=9).status_code == 409


def test_the_last_prints(c, farm):  # noqa: F811
    def row(i, name, at, printer=10, archive=True):
        return {"id": i, "archive_id": 100 + i if archive else None, "print_name": name, "printer_id": printer, "status": "completed", "completed_at": f"2026-12-{at}T10:00:00"}
    farm.answers["/print-log/"] = {"items": [row(1, "hook", 20), row(2, "hook", 22), row(3, "gone", 23, archive=False), row(4, "clip", 21, printer=9)]}
    assert [(x["print"], x["title"], x["printer"]) for x in c.get(f"{M}/prints/last").json()["prints"]] == [(102, "hook", "H2C"), (104, "clip", "U1")]
    c.get(f"{M}/prints/last?printer=U1")
    assert farm.calls[-1][3]["printer_id"] == 9 or any((x[3] or {}).get("printer_id") == 9 for x in farm.calls)


def test_who_may(c, farm, monkeypatch):  # noqa: F811
    _as(monkeypatch, "view")
    assert _look(c)["may"] == {"queue": False}
    assert _send(c, printer_id=20, plates=[1]).status_code == 403 and _send(c, "prints/40", printer_id=10, plates=[2]).status_code == 403
    assert c.post(f"{M}/slices/1/approve").status_code == 403


def test_only_the_printers_somebody_has(c, farm, monkeypatch):  # noqa: F811
    _only(monkeypatch, "20")
    d = _look(c)
    assert [x["id"] for x in d["printers"]] == [20] and d["any"]["can"] is False
    assert _send(c, printer_id=10, plates=[1]).status_code == 404 and _send(c, plates=[1]).status_code == 400
    assert c.get(f"{M}/prints/40/print-options").status_code == 404, "printed on somebody else's printer"


def test_the_app_knows_the_hub_can(c, farm):  # noqa: F811
    assert {"print_step", "print_again", "slice_check"} <= set(c.get(f"{M}/me").json()["features"])


# ---------------------------------------------------------------- a product's slice

@pytest.fixture
def slice_(farm, env):
    from app.db import SessionLocal
    from app.models import Model, PrinterProfile, SliceResult
    from app.services import slicing
    with SessionLocal() as db:
        prof = PrinterProfile(name="H2C check", farm_printer="H2C", machine_preset="Bambu Lab H2C 0.4 nozzle", active=True)
        m = Model(code="CHK-1", name="Check me", slug="check-me")
        db.add_all([prof, m])
        db.flush()
        r = SliceResult(model_id=m.id, profile_id=prof.id, state="review", engine="orca", engine_version="v2.4.0", file_ids=[901], previews=["preview_plate_1.png"],
                        stats={"time_s": 4000, "grams": 31.5, "copies": 1, "warnings": ["the first layer is thin"], "tools": [{"material": "PLA", "color_hex": "#112233", "grams": 31.5}]},
                        spec={"_opts": {"layer_height": 0.2, "approve": True}}, problems=[])
        db.add(r)
        db.commit()
        ids = r.id, m.id, prof.id
    folder = slicing.preview_dir(ids[0])
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "preview_plate_1.png").write_bytes(b"\x89PNG")
    yield ids
    with SessionLocal() as db:
        for kind, i in ((SliceResult, ids[0]), (Model, ids[1]), (PrinterProfile, ids[2])):
            row = db.get(kind, i)
            if row:
                db.delete(row)
        db.commit()


def test_a_slice_waits_for_a_look(c, slice_, monkeypatch):  # noqa: F811
    from app.routers import slicing as pages
    rid, mid, pid = slice_
    d = c.get(f"{M}/slices/{rid}").json()
    assert d["state"] == "review" and d["printer"] == "H2C check" and d["pictures"] == 1 and d["time_s"] == 4000 and d["may"] == {"approve": True}
    assert d["warnings"] == ["The first layer is thin."] and d["filaments"][0]["color"] == "#112233"
    assert c.get(f"{M}/slices/{rid}/picture/1").content == b"\x89PNG" and c.get(f"{M}/slices/{rid}/picture/2").status_code == 404
    done = []
    monkeypatch.setattr(pages, "approve", lambda i, db, p: done.append(i))
    assert c.post(f"{M}/slices/{rid}/approve").json() == {"ok": True, "profile_id": pid, "printer": "H2C check"} and done == [rid]
    asked = []

    class Job:
        id = 5
    monkeypatch.setattr(pages, "_queue", lambda db, m, p, opts, actor: asked.append((m, p, opts)) or Job)
    assert c.post(f"{M}/slices/{rid}/again").json()["job_id"] == 5 and asked == [(mid, pid, {"layer_height": 0.2})]
    assert c.get(f"{M}/slices/999999").status_code == 404


def test_an_approved_slice_is_not_approved_twice(c, slice_):  # noqa: F811
    from app.db import SessionLocal
    from app.models import Model, SliceResult
    from app.routers.mobile_print import to_check
    with SessionLocal() as db:
        assert to_check(db, db.get(Model, slice_[1])) == [
            {"id": slice_[0], "profile_id": slice_[2], "printer": "H2C check", "time_s": 4000, "grams": 31.5, "warnings": 1}]
    with SessionLocal() as db:
        r = db.get(SliceResult, slice_[0])
        r.state, r.approved_file_ids = "approved", [901]
        db.commit()
        assert to_check(db, db.get(Model, slice_[1])) == []
    assert c.post(f"{M}/slices/{slice_[0]}/approve").status_code == 409


def test_a_slice_on_somebody_elses_printer_does_not_exist(c, slice_, monkeypatch):  # noqa: F811
    _only(monkeypatch, "20")
    assert c.get(f"{M}/slices/{slice_[0]}").status_code == 404
