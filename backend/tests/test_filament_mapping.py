"""Filament mapping: the options a waiting job shows, mapping it (start, or reslice first), and the alert link."""
import pytest

from app.services import filament_mapping as fm

from tests.test_teams import as_user, people, real_auth  # noqa: F401  (fixtures)

REQS = [{"slot_id": 1, "type": "PLA", "color": "#000000"}, {"slot_id": 2, "type": "PETG", "color": "#FFFFFF"}]


def _printer(pid, name, model, loaded, same=True):
    return {"printer_id": pid, "name": name, "model": model, "connected": True, "reports_filament": True,
            "same_model": same, "loaded": loaded, "match": {"ok": False},
            "slots": [{"slot_id": 1, "suggested": loaded[0]["global_tray_id"], "grade": "close", "delta_e": 3.1},
                      {"slot_id": 2, "suggested": loaded[1]["global_tray_id"], "grade": "different_material",
                       "delta_e": None}]}


class FakeFarm:
    kind = "openprinthq"

    def __init__(self):
        self.maps = []
        self.released = []
        self.level = None

    def printers(self):
        return {"printers": [{"id": 1, "name": "H2D"}, {"id": 2, "name": "H2C"}]}

    def filament_options(self, job_id, all_printers=False):
        h2d = _printer(1, "H2D", "H2D", [{"global_tray_id": 0, "type": "PLA", "color": "#101010"},
                                          {"global_tray_id": 1, "type": "PLA", "color": "#FFFFFF"},
                                          {"global_tray_id": 2, "type": "PETG", "color": "#FFFFFF"}])
        h2c = _printer(2, "H2C", "H2C", [{"global_tray_id": 4, "type": "PLA", "color": "#000000"},
                                          {"global_tray_id": 5, "type": "PETG", "color": "#F0F0F0"}], same=False)
        return {"item_id": int(job_id), "job_name": "Gear housing", "status": "pending", "level": "close",
                "sliced_for_model": "H2D", "requirements": REQS, "printers": [h2d] + ([h2c] if all_printers else [])}

    def filament_map(self, job_id, printer_id, slots, remember=True, file_ref=None, by=None):
        self.maps.append((int(job_id), printer_id, slots, remember, file_ref))
        return {"item_id": int(job_id), "confirmed": True}

    def release_job(self, job_id):
        self.released.append(int(job_id))

    def job_mirror(self, job_id):
        return {"id": job_id, "name": "Gear housing", "status": "held", "metadata": {"file_uuid": "60"}}

    def filament_unmatched(self):
        return [{"item_id": 7, "job_name": "Gear housing", "printers": [{"printer_id": 1, "printer_name": "H2D"}]},
                {"item_id": 8, "job_name": "Other", "printers": [{"printer_id": 2, "printer_name": "H2C"}]}]

    def set_job_match_level(self, job_id, level):
        self.level = level
        return {}

    def filament_settings(self):
        return {"level": "close"}


@pytest.fixture
def fake(monkeypatch):
    from app import clients
    from app.services import farm, printer_access
    f = FakeFarm()
    monkeypatch.setattr(clients, "farm", lambda: f)
    monkeypatch.setattr(clients, "farm_kind", lambda team_id=None: "openprinthq")
    monkeypatch.setattr(farm, "_client", lambda: f)
    printer_access._cache.update(at=0.0, printers=[])
    yield f
    printer_access._cache.update(at=0.0, printers=[])


def _job(ext="7", model=False):
    from app.db import session_scope
    from app.models import FarmJob, Model
    import secrets
    with session_scope() as db:
        mid = None
        if model:
            tag = secrets.token_hex(3)
            m = Model(code=f"FM-{tag}", name="Gear housing", slug=f"gear-{tag}")
            db.add(m)
            db.flush()
            mid = m.id
        db.add(FarmJob(external_id=ext, name="Gear housing", status="waiting_filament", model_id=mid,
                       waiting_reason="Filament doesn't match: H2D: filament 2 PETG #FFFFFF"))


def test_options_and_a_same_material_mapping_starts(fake, people, real_auth):
    _job("7")
    c = as_user(people["owner"])
    r = c.get("/api/farm/jobs/7/filament")
    assert r.status_code == 200, r.text
    o = r.json()
    assert [p["name"] for p in o["printers"]] == ["H2D"] and o["can_reslice"] is False
    assert [s["needs_reslice"] for s in o["printers"][0]["slots"]] == [False, True]   # PLA tray offered for PETG
    r = c.post("/api/farm/jobs/7/filament", json={"printer_id": 1, "slots": [{"slot_id": 1, "global_tray_id": 0},
                                                                            {"slot_id": 2, "global_tray_id": 2}]})
    assert r.status_code == 200, r.text
    assert r.json()["started"] is True and r.json()["reslice"] is False
    assert fake.maps == [(7, 1, [{"slot_id": 1, "global_tray_id": 0}, {"slot_id": 2, "global_tray_id": 2}], True, None)]
    # the phone app has the same routes
    assert as_user(people["member"]).get("/api/mobile/v1/farm/jobs/7/filament").status_code == 200


def test_a_failed_job_on_its_way_to_another_printer_is_known_at_once_and_starts_once_mapped(fake, people, real_auth):
    """The Print queue makes a held copy of a failed job and opens this page: nothing waits for the next sync."""
    c = as_user(people["owner"])
    o = c.get("/api/farm/jobs/91/filament?all_printers=true").json()
    assert o["reslice_unavailable"] and [p["name"] for p in o["printers"]] == ["H2D", "H2C"]
    r = c.post("/api/farm/jobs/91/filament", json={"printer_id": 1, "slots": [{"slot_id": 1, "global_tray_id": 0}, {"slot_id": 2, "global_tray_id": 2}]})
    assert r.status_code == 200, r.text
    assert fake.released == [91]


def test_mistakes_are_refused(fake, people, real_auth):
    _job("17")
    c = as_user(people["owner"])
    one = [{"slot_id": 1, "global_tray_id": 0}]
    assert c.post("/api/farm/jobs/17/filament", json={"printer_id": 1, "slots": one}).status_code == 400  # slot 2 missing
    twice = one + [{"slot_id": 2, "global_tray_id": 0}]
    r = c.post("/api/farm/jobs/17/filament", json={"printer_id": 1, "slots": twice})
    assert r.status_code == 400 and "one of the model" in r.json()["detail"]
    assert c.post("/api/farm/jobs/17/filament", json={"printer_id": 9, "slots": one}).status_code == 404
    # Another material may be resliced for, but this job has no model in the hub. Another printer model has to be.
    pla_for_petg = one + [{"slot_id": 2, "global_tray_id": 1}]
    for body in ({"printer_id": 1, "slots": pla_for_petg, "reslice": True},
                 {"printer_id": 2, "slots": [{"slot_id": 1, "global_tray_id": 4}, {"slot_id": 2, "global_tray_id": 5}], "reslice": False}):
        r = c.post("/api/farm/jobs/17/filament", json=body)
        assert r.status_code == 409 and "sliced again" in r.json()["detail"]
    assert fake.maps == []
    # viewers can look but not map
    assert as_user(people["viewer"]).post("/api/farm/jobs/17/filament",
                                          json={"printer_id": 1, "slots": twice}).status_code == 403


@pytest.mark.parametrize("source,reslice", [(False, None), (False, False), (True, False)])
def test_another_material_prints_as_sliced(fake, people, real_auth, monkeypatch, source, reslice):
    """PLA for the PETG: the person picked it, and the file says how hot it prints. It is named, and nothing refuses it."""
    from app.services import slicing
    monkeypatch.setattr(slicing, "choose_sources", lambda model, file_id=None: [])
    ext = f"4{int(source)}{int(reslice is None)}"
    _job(ext, model=source)
    slots = [{"slot_id": 1, "global_tray_id": 0}, {"slot_id": 2, "global_tray_id": 1}]
    r = as_user(people["owner"]).post(f"/api/farm/jobs/{ext}/filament", json={"printer_id": 1, "slots": slots, **({} if reslice is None else {"reslice": reslice})})
    assert r.status_code == 200, r.text
    assert r.json()["started"] is True and r.json()["why"] == ["filament 2 prints in PLA instead of PETG"]
    assert fake.maps == [(int(ext), 1, slots, True, None)]


@pytest.mark.parametrize("reslice", [None, True])
def test_another_material_is_resliced_when_asked(fake, people, real_auth, monkeypatch, reslice):
    """An app that doesn't ask yet gets what it got before."""
    from types import SimpleNamespace
    from app.services import plate_reslice, slicing
    monkeypatch.setattr(slicing, "choose_sources", lambda model, file_id=None: [])
    monkeypatch.setattr(plate_reslice, "profile_for", lambda db, name: SimpleNamespace(id=42, name=name))
    ext = f"5{int(reslice is None)}"
    _job(ext, model=True)
    r = as_user(people["owner"]).post(f"/api/farm/jobs/{ext}/filament", json={
        "printer_id": 1, "slots": [{"slot_id": 1, "global_tray_id": 0}, {"slot_id": 2, "global_tray_id": 1}], "reslice": reslice})
    assert r.status_code == 200, r.text
    assert r.json()["reslice"] is True and fake.maps == []


def test_another_printer_model_reslices_first(fake, people, real_auth, monkeypatch):
    from types import SimpleNamespace
    from app.db import session_scope
    from app.models import FarmJob, Job
    from app.services import plate_reslice, slicing
    monkeypatch.setattr(slicing, "choose_sources", lambda model, file_id=None: [])
    monkeypatch.setattr(plate_reslice, "profile_for", lambda db, name: SimpleNamespace(id=42, name=name))
    _job("27", model=True)
    c = as_user(people["owner"])
    assert c.get("/api/farm/jobs/27/filament").json()["can_reslice"] is True
    # Another printer model also needs a reslice, even with the same materials.
    r = c.post("/api/farm/jobs/27/filament", json={"printer_id": 2, "slots": [{"slot_id": 1, "global_tray_id": 4},
                                                                             {"slot_id": 2, "global_tray_id": 5}]})
    assert r.status_code == 200, r.text
    assert r.json()["reslice"] is True and "H2C is a H2C" in r.json()["why"][0]
    assert fake.maps == []
    with session_scope() as db:
        job = db.query(Job).filter(Job.kind == "farm.filament_reslice").order_by(Job.id.desc()).first()
        assert job.payload["printer_id"] == 2 and job.payload["profile_id"] == 42
        assert job.payload["materials"] == [{"slot_id": 1, "material": "PLA", "color": "#000000"},
                                            {"slot_id": 2, "material": "PETG", "color": "#F0F0F0"}]
        fj = db.query(FarmJob).filter(FarmJob.external_id == "27").one()
        assert fj.plate_reslice["state"] == "slicing" and fj.plate_reslice["kind"] == "filament"


def test_unmatched_list_level_and_settings(fake, people, real_auth):
    c = as_user(people["owner"])
    assert [j["item_id"] for j in c.get("/api/farm/filament-matching/unmatched").json()["jobs"]] == [7, 8]
    assert c.put("/api/farm/jobs/7/match-level", json={"level": "family"}).json() == {"ok": True, "level": "family"}
    assert fake.level == "family"
    assert c.put("/api/farm/jobs/7/match-level", json={"level": "loose"}).status_code == 400
    assert c.get("/api/mobile/v1/farm/filament-matching/settings").json() == {"level": "close"}


def test_the_alert_opens_the_mapping_screen(monkeypatch):
    from app.db import session_scope
    from app.models import FarmJob
    from app.services import alerts, farm
    sent = []
    monkeypatch.setattr(alerts, "notify", lambda db, kind, title, message, link=None, photo=None, ref=None, subject=None:
                        sent.append((kind, title, message, link)) or ["ntfy"])
    with session_scope() as db:
        fj = FarmJob(external_id="77", name="Gear housing", status="waiting_filament",
                     waiting_reason="Filament doesn't match: H2D: filament 2 PETG #FFFFFF")
        db.add(fj)
        db.flush()
        farm.transition(db, fj, "queued", live=True)
    kind, title, message, link = sent[-1]
    assert kind == "waiting_filament" and title == "Filament needs mapping: Gear housing"
    assert link.endswith("/farm/jobs/77/filament") and "Tap to choose" in message


def test_the_reslice_task_swaps_the_file_in_and_maps_it(fake, monkeypatch):
    from types import SimpleNamespace
    from app.db import session_scope
    from app.models import FarmJob, PlateSlice, PrinterProfile
    from app.services import filament_mapping as fmap, plate_reslice, shop, slicing
    seen = {}

    def slice_into(db, model, prof, ps, opts, actor):
        seen["opts"] = opts
        ps.problems = []
        return {"files": [1]}

    monkeypatch.setattr(slicing, "_slice_into", slice_into)
    monkeypatch.setattr(plate_reslice, "approve", lambda db, ps, actor: None)
    monkeypatch.setattr(plate_reslice, "pick_file", lambda db, fj, ps: SimpleNamespace(id=5))
    monkeypatch.setattr(shop, "ensure_farm_file", lambda f: "88")
    _job("37", model=True)
    with session_scope() as db:
        prof = PrinterProfile(name="H2C", farm_printer="H2C", machine_preset="Bambu Lab H2C 0.4 nozzle")
        db.add(prof)
        db.flush()
        fj = db.query(FarmJob).filter(FarmJob.external_id == "37").one()
        mats = [{"slot_id": 1, "material": "PLA", "color": "#000000"}, {"slot_id": 2, "material": "PETG", "color": "#F0F0F0"}]
        slots = [{"slot_id": 1, "global_tray_id": 4}, {"slot_id": 2, "global_tray_id": 5}]
        out = fmap.run_reslice(db, {"farm_job_id": fj.id, "profile_id": prof.id, "printer_id": 2, "printer_name": "H2C",
                                    "slots": slots, "materials": mats, "remember": True, "actor": "ann"})
        assert out["mapped"] is True and out["file_ref"] == "88"
        assert seen["opts"]["filament_materials"] == [{"material": "PLA", "color": "#000000"},
                                                       {"material": "PETG", "color": "#F0F0F0"}]
        assert fake.maps == [(37, 2, slots, True, "88")]
        assert fj.plate_reslice["state"] == "mapped" and fj.file_ref == "88"
        assert db.query(PlateSlice).filter(PlateSlice.model_id == fj.model_id).one().plate.startswith("std#")
        # leave no printer profile behind for other tests that pick one
        db.query(PlateSlice).filter(PlateSlice.model_id == fj.model_id).delete()
        db.delete(prof)


def test_filament_spec_takes_the_mapped_filaments(monkeypatch):
    from types import SimpleNamespace
    from app.services import slicing
    prof = SimpleNamespace(tools=[{"nozzle": 0.4}], filament_presets={"PLA": "Generic PLA", "PETG": "Generic PETG"},
                           machine_preset="m", engine="orca")
    model = SimpleNamespace(product=SimpleNamespace(filaments=[SimpleNamespace(slot=1, material="PLA", color_hex="#111111"),
                                                               SimpleNamespace(slot=2, material="PLA", color_hex="#EEEEEE")]))
    monkeypatch.setattr(slicing, "ensure_tools", lambda p: p.tools)
    names, colors, _, _ = slicing.filament_spec(model, prof, None)
    assert names == ["Generic PLA", "Generic PLA"] and colors == ["#111111", "#EEEEEE"]
    names, colors, _, _ = slicing.filament_spec(model, prof, None, [{"material": "PLA", "color": "#000000"},
                                                                    {"material": "PETG", "color": "#FFFFFF"}])
    assert names == ["Generic PLA", "Generic PETG"] and colors == ["#000000", "#FFFFFF"]


def test_the_external_holder_is_out_while_a_track_switch_is_connected(monkeypatch):
    """An H2C with the switch: the filament is in its AMS HT, and the printer still reports what was last set on the holder."""
    from app.clients.openprinthq_api import OpenPrintHQClient
    status = {"ams": [{"id": 128, "ams_type": 4, "tray": [{"id": 0, "tray_type": "PETG", "tray_color": "D02727FF"}]}],
              "vt_tray": [{"id": 254, "tray_type": "PETG", "tray_color": "F72323FF"}, {"id": 255, "tray_type": ""}], "fila_switch": {"installed": True}}
    needs, slots = [{"slot_id": 1, "type": "PETG", "nozzle_id": 0}], [{"ams_id": 128, "tray_id": 0, "extruders": [0, 1]}, {"ams_id": 255, "tray_id": 0, "extruders": [0]}]
    pick = lambda st, ams: fm.chosen("H2C", needs, st, slots, [{"slot": 1, "ams_id": ams, "tray_id": 0}])  # noqa: E731
    assert list(fm.spools(status)) == [(128, 0)] and pick(status, 128) == [128]
    with pytest.raises(fm.MappingError, match="Filament Track Switch is connected"):
        pick(status, 255)
    c = OpenPrintHQClient.__new__(OpenPrintHQClient)
    monkeypatch.setattr(OpenPrintHQClient, "_printers_raw", lambda self: [{"id": 10}])
    units = lambda st: monkeypatch.setattr(OpenPrintHQClient, "_status", lambda self, pid: st) or [x["unit"] for x in c.filament_assignments()["printers"][10]["assignments"]]  # noqa: E731
    assert units(status) == [128]
    for switch in (None, {"installed": False}):     # any other printer prints from its holder as before
        st = {**status, "fila_switch": switch}
        assert pick(st, 255) == [254] and units(st) == [128, "external"]


def test_picking_the_toolhead_for_each_filament():
    """A Snapmaker U1: four toolheads with a spool each. The numbers the engine gets are toolheads, and two filaments may share one."""
    head = lambda i, kind, live=True: {"ams_id": 255, "tray_id": i, "ams_type": "Toolhead", "extruders": [i],  # noqa: E731
                                       "live": {"tray_type": kind} if live else None, "assignment": {"material": kind}}
    slots = [head(0, "PLA"), head(1, "PETG"), head(2, "PLA"), head(3, None)]
    needs = [{"slot_id": 1, "type": "PLA", "nozzle_id": 0}, {"slot_id": 2, "type": "PLA", "nozzle_id": 1}, {"slot_id": 4, "type": "PETG", "nozzle_id": 3}]
    pick = lambda heads, tool_map=True, s=slots: fm.chosen("U1", needs, {}, s, [{"slot": n["slot_id"], "ams_id": 255, "tray_id": h}  # noqa: E731
                                                                              for n, h in zip(needs, heads)], tool_map)
    assert pick([2, 0, 1]) == [2, 0, -1, 1] and pick([2, 2, 1]) == [2, 2, -1, 1]
    assert pick([1, 0, 1]) == [1, 0, -1, 1]       # PLA from the toolhead with PETG: theirs to pick
    with pytest.raises(fm.MappingError, match="no longer has"):
        pick([3, 0, 1])
    unnamed = [*slots[:3], {**head(3, None), "live": {"tray_type": None, "exists": True}}]
    assert pick([3, 0, 1], True, unnamed) == [3, 0, -1, 1]      # filament in it that nobody named on the printer's screen
    # One that takes no map prints each on its own toolhead. It reports no filament either, so the spools the hub has there count.
    own = [head(0, "PLA", False), head(1, "PLA", False), head(2, "PLA", False), head(3, "PETG", False)]
    assert pick([0, 1, 3], False, own) == [0, 1, -1, 3]
    with pytest.raises(fm.MappingError, match="the toolhead it was sliced for"):
        pick([1, 0, 3], False, own)


def test_any_loaded_spool_prints_any_filament():
    """James's H3C: the plate asks for PA11-CF and the printer calls the spool in it PA-CF. And PLA, where somebody wants that."""
    status = {"ams": [{"id": 32, "ams_type": 6, "tray": [{"id": 0, "tray_type": "PA-CF"}, {"id": 1, "tray_type": "PLA"}, {"id": 2, "tray_type": ""}]}],
              "vt_tray": [{"id": 254, "tray_type": ""}]}
    slots = [{"ams_id": 32, "tray_id": i, "extruders": [0]} for i in range(3)] + [{"ams_id": 255, "tray_id": 0, "extruders": [0]}]
    pick = lambda ams, tray, nozzle=0: fm.chosen("H3C", [{"slot_id": 1, "type": "PA11-CF", "nozzle_id": nozzle}], status, slots, [{"slot": 1, "ams_id": ams, "tray_id": tray}])  # noqa: E731
    assert pick(32, 0) == [28] and pick(32, 1) == [29]
    assert pick(255, 0) == [254]                  # an external holder nobody told the printer about
    with pytest.raises(fm.MappingError, match="no longer has"):
        pick(32, 2)                               # an AMS slot it says is empty
    with pytest.raises(fm.MappingError, match="doesn't reach the nozzle"):
        pick(32, 0, nozzle=1)


def test_filaments_may_share_a_spool():
    status = {"ams": [{"id": 0, "ams_type": 1, "tray": [{"id": 0, "tray_type": "PLA"}]}], "vt_tray": []}
    needs = [{"slot_id": 1, "type": "PLA"}, {"slot_id": 2, "type": "PLA"}]
    assert fm.chosen("P2S", needs, status, [], [{"slot": i, "ams_id": 0, "tray_id": 0} for i in (1, 2)]) == [0, 0]
