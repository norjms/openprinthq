"""The phone app's library and slicing (routers/mobile_library.py, services/phone_slicing.py)."""
import pytest
from fastapi.testclient import TestClient

from app.clients.base import ApiError

H2D, H2D6, MK4S = "Bambu Lab H2D 0.4 nozzle", "Bambu Lab H2D 0.6 nozzle", "Prusa MK4S 0.4 nozzle"


def _p(ident, name, tier="standard", **more):
    return {"id": ident, "source": tier, "name": name, **more}


LISTING = {
    "orca_cloud": {"printer": [_p("u1", "Big one - OpenPrintHQ Farm", "orca_cloud", inherits=H2D), _p("u2", "H2D tuned", "orca_cloud", inherits=H2D)],
                   "process": [], "filament": []},
    "cloud": {"printer": [], "process": [_p("PP1", "0.12mm Fine @BBL X1C - Copy", "cloud")],
              "filament": [_p("GFSG00", "PETG Basic", "cloud", filament_type="PETG", compatible_printers=[H2D])]},
    "standard": {
        "printer": [_p(H2D, H2D), _p(H2D6, H2D6), _p(MK4S, MK4S)],
        "process": [_p("b", "0.08mm Extra Fine @BBL H2D", compatible_printers=[H2D]), _p("a", "0.20mm Standard @BBL H2D", compatible_printers=[H2D]),
                    _p("e", "0.30mm Standard @BBL H2D 0.6 nozzle", compatible_printers=[H2D6]), _p("c", "0.20mm SPEED @MK4S 0.4", compatible_printers=[MK4S])],
        "filament": [_p("f1", "Bambu PLA Basic @BBL H2D", filament_type="PLA", compatible_printers=[H2D]),
                     _p("f2", "Generic PETG @BBL H2D", filament_type="PETG", compatible_printers=[H2D]),
                     _p("f3", "Prusament PLA @PG", filament_type="PLA", compatible_printers=[MK4S])]}}


def _tray(ams, tray, kind, color, saved=None, **more):
    return {"ams_id": ams, "tray_id": tray, "tray_type": kind, "tray_sub_brands": kind and f"{kind} Basic", "tray_color": color, "exists": bool(kind),
            "saved_preset": saved, **more}


class FakeFarm:
    kind = "openprinthq"

    def __init__(self):
        self.files = [
            {"id": 1, "filename": "Desk_hook.stl", "file_size": 684, "created_at": "2026-12-20T10:00:00", "thumbnail_path": "x.png"},
            {"id": 2, "filename": "two+color.3mf", "file_size": 9000, "created_at": "2026-12-21T10:00:00", "thumbnail_path": None},
            {"id": 3, "filename": "two color.gcode.3mf", "file_size": 7000, "created_at": "2026-12-22T10:00:00", "sliced_for_model": "H2D",
             "print_time_seconds": 3600, "filament_used_grams": 12.5}]
        self.printers = [
            {"id": 11, "name": "Big one", "model": "O1D", "connection_type": "bambu"}, {"id": 12, "name": "MK4S", "model": None, "connection_type": "prusalink"},
            {"id": 13, "name": "P3C", "model": "N11", "connection_type": "bambu"}, {"id": 14, "name": "Gone", "model": "O1D", "connection_type": "bambu", "is_active": False}]
        self.nozzle, self.calls, self.queue_answer, self.job = "0.4", [], {"added": [{"file_id": 3, "queue_item_id": 77}], "errors": []}, {}
        self.uploaded, self.no_links, self.reused = [], False, None

    def _printers_raw(self):
        return self.printers

    def _status(self, pid):
        return {"nozzles": [{"nozzle_diameter": self.nozzle}]}

    def add_library_file(self, path, name):
        self.uploaded.append((name, open(path, "rb").read()))
        return {"id": self.reused or 9, "filename": name, "reused": bool(self.reused)}

    def request(self, method, path, **kw):
        class R:
            content, headers = b"\x89PNG", {"content-type": "image/png"}
        self.calls.append((method, path))
        return R()

    def e(self, method, path, **kw):
        self.calls.append((method, path, kw.get("json"), kw.get("params")))
        if path == "/library/files?include_root=false":
            return self.files
        if path == "/library/tags":
            return []
        if method == "PUT" and path.startswith("/library/files/"):
            if self.no_links:
                raise ApiError("openprinthq", 403, "not allowed")
            return {"id": 9}
        if path == "/library/files/2/plates":
            return {"plates": [{"index": 1, "name": "Left", "has_thumbnail": True}, {"index": 2, "name": "Right"}], "embedded_process": "0.08mm Extra Fine @BBL H2D"}
        if path.endswith("/filament-requirements"):
            if "/1/" in path:
                raise ApiError("openprinthq", 400, "not a 3MF")
            return {"filaments": [{"slot_id": 1, "type": "PLA", "color": "#FFFFFF", "used_in_plate": True, "used_grams": 9.6}, {"slot_id": 2, "type": "PLA", "color": "#112233", "used_in_plate": False},
                                  {"slot_id": 3, "type": "PETG", "color": "#101010", "used_in_plate": True}]}
        if path == "/slicer/loaded-spools":
            return {"printers": [{"id": 11, "ams": [{"id": 0, "trays": [
                _tray(0, 0, "PLA", "000000FF"), _tray(0, 1, "PLA", "F0F0F0FF"), _tray(0, 2, None, None),
                _tray(0, 3, "PETG", "222222FF", {"preset_source": "cloud", "preset_id": "GFSG00", "preset_name": "PETG Basic"})]}],
                "external": [_tray(255, 0, "ABS", "FF0000FF")]}]}
        if path == "/slicer/presets":
            return LISTING
        if method == "POST" and path.endswith("/slice"):
            return {"job_id": 5, "status": "pending"}
        if path.startswith("/slice-jobs/"):
            return self.job
        if path == "/library/files/add-to-queue":
            if isinstance(self.queue_answer, Exception):
                raise self.queue_answer
            return self.queue_answer
        raise AssertionError((method, path))

    def sent(self, end):
        return [c for c in self.calls if c[0] == "POST" and c[1].endswith(end)]


@pytest.fixture
def fake(env, monkeypatch):
    from app.routers import mobile_library
    f = FakeFarm()
    monkeypatch.setattr(mobile_library, "farm_client", lambda: f)
    mobile_library._listing.update(at=0.0, presets=None)
    mobile_library._listing["for"] = None
    return f


@pytest.fixture
def c(fake):
    from app.main import app
    return TestClient(app)


L = "/api/mobile/v1/library"


def _as(monkeypatch, *perms):
    from app import auth
    real = auth._perms
    monkeypatch.setattr(auth, "_perms", lambda p: real(list(perms)))


def test_the_list_is_newest_first_and_says_what_can_be_done(c):
    d = c.get(f"{L}/files").json()
    assert [f["id"] for f in d["files"]] == [3, 2, 1] and d["may"] == {"upload": True, "slice": True, "queue": True, "remove": True}
    sliced, two, hook = d["files"]
    assert sliced["sliced"] and not sliced["can_slice"] and sliced["kind"] == "gcode" and sliced["title"] == "two color" and sliced["time_s"] == 3600
    assert two["can_slice"] and not two["sliced"] and two["title"] == "two color" and not two["has_picture"]
    assert hook["title"] == "Desk hook" and hook["kind"] == "stl" and hook["has_picture"]
    assert hook["created_at"] == "2026-12-20T10:00:00Z", "the engine's times are UTC and do not say so"


def test_adding_a_file(c, fake):
    r = c.post(f"{L}/files", files={"file": ("../Clip.STL", b"solid a\nendsolid a\n")})
    assert r.status_code == 200 and r.json() == {"id": 9, "filename": "Clip.STL", "reused": False}
    assert fake.uploaded == [("Clip.STL", b"solid a\nendsolid a\n")]
    assert c.post(f"{L}/files", files={"file": ("a.step", b"x")}).status_code == 400
    assert "empty" in c.post(f"{L}/files", files={"file": ("a.stl", b"")}).json()["detail"]
    assert len(fake.uploaded) == 1


def test_the_page_a_file_was_downloaded_from_stays_with_it(c, fake):
    page = "https://www.printables.com/model/3161-3d-benchy"
    clip = {"file": ("Clip.stl", b"solid a\nendsolid a\n")}
    kept = lambda: [x[2] for x in fake.calls if x[0] == "PUT"]  # noqa: E731
    assert c.post(f"{L}/files", files=clip, data={"source_url": page}).json()["id"] == 9 and kept() == [{"external_url": page}]
    for bad in ("javascript:alert(1)", "https://me:secret@site.example/m", "ftp://site.example/a", "https://site.example/" + "a" * 500, "https://[", 'https://a.example/"x'):
        assert c.post(f"{L}/files", files=clip, data={"source_url": bad}).status_code == 200
    assert len(kept()) == 1, "only a plain web address, and the file is in anyway"
    fake.reused = 2                                           # the library had it: a page it has already stays
    c.post(f"{L}/files", files=clip, data={"source_url": page})
    assert len(kept()) == 2
    next(f for f in fake.files if f["id"] == 2)["external_url"] = "https://thangs.com/m/1"
    c.post(f"{L}/files", files=clip, data={"source_url": page})
    assert len(kept()) == 2
    assert {f["id"]: f["link"] for f in c.get(f"{L}/files").json()["files"]}[2] == "https://thangs.com/m/1"
    fake.reused, fake.no_links = None, True                   # the farm not taking the link does not lose the file
    assert c.post(f"{L}/files", files=clip, data={"source_url": page}).status_code == 200


def test_one_file_its_plates_and_where_it_can_be_queued(c):
    two = c.get(f"{L}/files/2").json()
    assert [p["name"] for p in two["plates"]] == ["Left", "Right"] and two["filaments"] == []
    d = c.get(f"{L}/files/3").json()
    assert d["filaments"] == [{"slot_id": 1, "type": "PLA", "color": "#FFFFFF", "grams": 9.6}, {"slot_id": 3, "type": "PETG", "color": "#101010", "grams": None}]
    assert "Big one" in [p["name"] for p in d["queue_printers"]] and "MK4S" not in [p["name"] for p in d["queue_printers"]]
    assert not {"Gone", "P3C"} & {p["name"] for p in d["queue_printers"]}, "not a switched-off printer, nor one of another make"
    assert c.get(f"{L}/files/999").status_code == 404
    assert c.get(f"{L}/files/2/picture?plate=2").headers["content-type"] == "image/png"


def test_options_start_on_the_best_choices(c, fake):
    d = c.get(f"{L}/files/2/slice-options").json()
    assert [(p["name"], p["can_slice"]) for p in d["printers"]] == [("Big one", True), ("MK4S", True), ("P3C", False)]
    assert d["printer"] == {"id": 11, "name": "Big one", "nozzle": "0.4"} and d["plate"] == 1 and d["problem"] is None
    assert [p["name"] for p in d["profiles"]] == ["Big one - OpenPrintHQ Farm", "H2D tuned", H2D] and d["profile"] == "orca_cloud::u1"
    assert d["process"] == "standard::b"                      # the one saved in the file
    assert {p["name"] for p in d["processes"]} == {"0.08mm Extra Fine @BBL H2D", "0.20mm Standard @BBL H2D"}
    assert [s["label"] for s in d["slots"]] == ["A1", "A2", "A4", "External 1"]
    one, three = d["filaments"]                               # filament 2 is not on this plate
    assert (one["slot_id"], one["slot"], one["preset_name"]) == (1, "0:1", "Bambu PLA Basic @BBL H2D")
    assert (three["slot_id"], three["slot"], three["preset"]) == (3, "0:3", "cloud::GFSG00")
    assert one["matches"] and three["matches"]


def test_a_filament_that_is_not_loaded_is_said(c, fake):
    real = fake.e
    fake.e = lambda m, path, **kw: {"printers": [{"id": 11, "external": [_tray(255, 0, "TPU", "FFFFFFFF")]}]} if path == "/slicer/loaded-spools" else real(m, path, **kw)
    d = c.get(f"{L}/files/2/slice-options?printer_id=11").json()
    assert [(f["slot"], f["matches"]) for f in d["filaments"]] == [("255:0", False), ("255:0", False)]


def test_the_nozzle_the_printer_reports_picks_the_profile(c, fake):
    """Their own profile is for the 0.4 nozzle, so it is not offered while the printer has a 0.6 on it."""
    fake.nozzle = "0.6"
    d = c.get(f"{L}/files/1/slice-options?printer_id=11").json()
    assert [p["name"] for p in d["profiles"]] == [H2D6] and [p["name"] for p in d["processes"]] == ["0.30mm Standard @BBL H2D 0.6 nozzle"]
    assert "No filament preset fits" in d["problem"]
    assert c.post(f"{L}/files/1/slice", json={"printer_id": 11}).status_code == 409


def test_a_printer_that_does_not_say_what_it_has_loaded(c):
    d = c.get(f"{L}/files/1/slice-options?printer_id=12").json()
    assert d["slots"] == [] and d["plates"] == [] and d["filaments"][0]["preset_name"] == "Prusament PLA @PG" and d["filaments"][0]["slot"] is None
    d = c.get(f"{L}/files/1/slice-options?printer_id=13").json()
    assert "can't slice for this printer" in d["problem"]


def test_slicing_sends_the_engine_every_filament_and_queues_nothing(c, fake):
    r = c.post(f"{L}/files/2/slice", json={"printer_id": 11, "plate": 2, "process": "standard::a", "filaments": [{"slot_id": 1, "slot": "0:0"}]})
    assert r.status_code == 200, r.text
    assert r.json()["job_id"] == 5 and r.json()["printer"]["name"] == "Big one"
    (_, _, body, _), = fake.sent("/slice")
    assert body == {"printer_preset": {"source": "orca_cloud", "id": "u1"}, "process_preset": {"source": "standard", "id": "a"},
                    "filament_preset": {"source": "standard", "id": "f1"},
                    "filament_presets": [{"source": "standard", "id": "f1"}, {"source": "standard", "id": "f1"}, {"source": "cloud", "id": "GFSG00"}],
                    "filament_colours": ["#000000", "#112233", "#222222"], "plate": 2}
    assert not fake.sent("/add-to-queue")


def test_choices_that_do_not_fit_are_refused(c, fake):
    for bad in ({"process": "standard::c"}, {"filaments": [{"slot_id": 1, "slot": "3:3"}]}, {"filaments": [{"slot_id": 1, "preset": "standard::f3"}]}):
        assert c.post(f"{L}/files/2/slice", json={"printer_id": 11, **bad}).status_code == 409
    assert c.post(f"{L}/files/2/slice", json={"printer_id": 11, "plate": 9}).status_code == 400
    assert c.post(f"{L}/files/3/slice", json={"printer_id": 11}).status_code == 400
    assert c.post(f"{L}/files/2/slice", json={"printer_id": 14}).status_code == 404
    assert not fake.sent("/slice")


def test_a_slice_job_as_it_goes(c, fake):
    fake.job = {"status": "running", "progress": {"stage": "Generating walls", "total_percent": 41.6}}
    d = c.get(f"{L}/slice-jobs/5").json()
    assert (d["status"], d["progress"], d["stage"], d["file"]) == ("running", 42, "Generating walls", None)
    fake.job = {"status": "completed", "progress": None, "result": {"library_file_id": 31, "name": "two color.gcode.3mf", "print_time_seconds": 700, "filament_used_g": 4.2}}
    assert c.get(f"{L}/slice-jobs/5").json()["file"] == {"id": 31, "title": "two color", "time_s": 700, "grams": 4.2}
    fake.job = {"status": "failed", "error_detail": "The model is larger than the plate"}
    assert c.get(f"{L}/slice-jobs/5").json()["error"] == "The model is larger than the plate"


def test_queueing(c, fake):
    assert c.post(f"{L}/files/3/queue", json={"printer_id": 11}).json()["queue_item_id"] == 77
    assert fake.sent("/add-to-queue")[0][2] == {"file_ids": [3], "printer_id": 11}
    r = c.post(f"{L}/files/3/queue", json={"printer_id": 12})
    assert r.status_code == 409 and "sliced for H2D" in r.json()["detail"]
    assert c.post(f"{L}/files/2/queue", json={"printer_id": 11}).status_code == 400
    assert len(fake.sent("/add-to-queue")) == 1
    fake.queue_answer = ApiError("openprinthq", 400, '{"detail": {"message": "No files could be added", "errors": [{"file_id": 3, "error": "File not found on disk"}]}}')
    r = c.post(f"{L}/files/3/queue", json={"printer_id": 11})
    assert r.status_code == 400 and r.json()["detail"] == "File not found on disk"


def test_permissions(c, fake, monkeypatch):
    _as(monkeypatch, "view")
    assert c.get(f"{L}/files").json()["may"] == {"upload": False, "slice": False, "queue": False, "remove": False}
    assert c.post(f"{L}/files", files={"file": ("a.stl", b"x")}).status_code == 403
    assert c.post(f"{L}/files/2/slice", json={"printer_id": 11}).status_code == 403
    assert c.post(f"{L}/files/3/queue", json={"printer_id": 11}).status_code == 403
    assert not fake.uploaded and not fake.sent("/slice") and not fake.sent("/add-to-queue")


def test_a_printer_that_is_not_theirs_does_not_exist(c, fake, monkeypatch):
    from app.services import printer_access
    monkeypatch.setattr(printer_access, "allowed", lambda db, p: {"12"})
    d = c.get(f"{L}/files/2/slice-options").json()
    assert [p["name"] for p in d["printers"]] == ["MK4S"] and d["printer"]["name"] == "MK4S"
    assert c.post(f"{L}/files/2/slice", json={"printer_id": 11}).status_code == 404
    assert c.post(f"{L}/files/3/queue", json={"printer_id": 11}).status_code == 404
    assert c.get(f"{L}/files/3").json()["queue_printers"] == []


def test_the_farm_not_answering(c, fake, monkeypatch):
    def down(*a, **k):
        raise ApiError("openprinthq", None, "ConnectError")
    monkeypatch.setattr(fake, "e", down)
    assert c.get(f"{L}/files").status_code == 502


@pytest.mark.parametrize("sliced,printer,want", [
    ("H2D", {"name": "x", "model": "O1D", "family": "bambu"}, True), ("Bambu Lab H2D", {"name": "x", "model": "H2D", "family": "bambu"}, True),
    ("H2D", {"name": "MK4S", "model": None, "family": "prusalink"}, False), ("MK4S", {"name": "MK4S", "family": "prusalink"}, True),
    (None, {"name": "x", "model": "O1D", "family": "bambu"}, None), ("H2D", {"name": "Odd", "model": "Thing", "family": "klipper"}, False),
    # Printers OrcaSlicer has no profile for: only a file that names their own model.
    ("H2D", {"name": "P3C", "model": "N11", "family": "bambu"}, False), ("P3C", {"name": "P3C", "model": "N11", "family": "bambu"}, True),
    ("X2D", {"name": "MK4S", "family": "prusalink"}, False), ("X2D", {"name": "Left", "model": "Bambu Lab X2D", "family": "bambu"}, True)])
def test_runs_on(sliced, printer, want):
    from app.services.phone_slicing import runs_on
    assert runs_on(sliced, printer) is want


@pytest.mark.parametrize("ams,tray,ht,want", [(0, 0, False, "A1"), (3, 2, False, "D3"), (128, 0, True, "HT-A"), (33, 2, False, "Rack 3"), (255, 1, False, "External 2")])
def test_slot_labels(ams, tray, ht, want):
    from app.services.phone_slicing import slot_label
    assert slot_label(ams, tray, ht) == want


# ---------------------------------------------------------------- where a model came from

def _threemf(**said):
    import io
    import zipfile
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("3D/3dmodel.model", "<model>" + "".join(f'<metadata name="{k}">{v}</metadata>' for k, v in said.items()) + "<resources/></model>")
    return b.getvalue()


def _jpeg():
    import io
    from PIL import Image
    b = io.BytesIO()
    Image.new("RGB", (2000, 1000), (10, 20, 30)).save(b, "JPEG")
    return b.getvalue()


THING = "https://www.thingiverse.com/thing:763622"


@pytest.fixture
def thing(fake, monkeypatch):
    """A Thingiverse model with an STL, a zip, a STEP file and two pictures, one of them broken."""
    import io
    import zipfile
    from app import sources
    from app.services import library_site
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("parts/lid.STL", b"solid b\nendsolid b\n")
        f.writestr("parts/readme.txt", b"hello")
        f.writestr("__MACOSX/lid.stl", b"junk")
    n = {"platform": "thingiverse", "id": "763622", "url": THING, "title": "Boat", "designer": {"name": "Ann"},
         "license_raw": "Creative Commons - Attribution", "photos": ["https://p/1.jpg", "https://p/2.jpg"], "files": []}
    monkeypatch.setattr(sources, "fetch", lambda *a, **k: n)
    monkeypatch.setattr(sources, "reads_files", lambda db, p: p not in sources.BROWSER_FILES)
    pics = {"https://p/1.jpg": b"not a picture", "https://p/2.jpg": _jpeg()}
    monkeypatch.setattr(sources, "files_and_pictures", lambda db, x: (
        [("boat.stl", b"solid a\nendsolid a\n"), ("all.zip", z.getvalue()), ("boat.step", b"ISO")], pics.__getitem__))
    monkeypatch.setattr(library_site, "farm_client", lambda: fake)
    ids = iter(range(40, 60))

    def add(path, name):
        i = next(ids)
        fake.uploaded.append((name, open(path, "rb").read()))
        fake.files.append({"id": i, "filename": name, "file_size": 9, "created_at": f"2026-12-28T10:00:{i}", "thumbnail_path": None})
        return {"id": i, "filename": name, "reused": False}
    monkeypatch.setattr(fake, "add_library_file", add)
    return n


def _run(job_id):
    from app.db import SessionLocal
    from app.jobs import HANDLERS
    from app.models import Job
    import app.tasks  # noqa: F401
    with SessionLocal() as db:
        out = HANDLERS["library.from_site"](db, db.get(Job, job_id))
        db.commit()
    return out


def test_a_model_from_a_site_lands_in_the_library_and_makes_no_product(c, fake, thing):
    from sqlalchemy import func, select
    from app.db import SessionLocal
    from app.models import Model, Product

    def made():
        with SessionLocal() as db:
            return [db.execute(select(func.count(x.id))).scalar() for x in (Model, Product)]
    before = made()
    assert c.get(f"{L}/known", params={"url": THING}).json() == {"files": [], "model": None, "can_fetch": True}
    r = c.post(f"{L}/from-site", json={"url": THING})
    assert r.status_code == 200, r.text
    out = _run(r.json()["job_id"])
    assert [f["filename"] for f in out["files"]] == ["boat.stl", "lid.STL"] and out["left_out"] == 2
    assert made() == before
    assert [x[2] for x in fake.calls if x[0] == "PUT"] == [{"external_url": THING}] * 2
    for f in fake.files[-2:]:
        f["external_url"] = THING
    f = next(x for x in c.get(f"{L}/files").json()["files"] if x["id"] == out["files"][0]["id"])
    assert f["from"] == {"site": "Thingiverse", "title": "Boat", "designer": "Ann", "license": f["from"]["license"], "sellable": True, "pictures": 1}
    assert f["from"]["license"] and f["has_picture"] and f["can_slice"]
    assert c.get(f"{L}/files/{f['id']}/slice-options").json()["file"]["from"]["designer"] == "Ann"
    got = c.get(f"{L}/files/{f['id']}/picture?n=1")
    assert got.headers["content-type"] == "image/jpeg" and c.get(f"{L}/files/{f['id']}/picture?n=2").status_code == 404
    known = c.get(f"{L}/known", params={"url": "http://thingiverse.com/thing:763622/files"}).json()
    assert len(known["files"]) == 2, "another address of the same model"


def test_a_file_with_the_same_number_later_is_not_the_same_file(c, fake, thing):
    out = _run(c.post(f"{L}/from-site", json={"url": THING}).json()["job_id"])
    fid = out["files"][0]["id"]
    next(f for f in fake.files if f["id"] == fid)["created_at"] = "2027-01-01T00:00:00"
    assert c.get(f"{L}/files/{fid}").json()["from"] is None


def test_a_site_only_a_person_reads_is_not_asked(c, fake, monkeypatch):
    from app import sources
    monkeypatch.setattr(sources, "fetch", lambda *a, **k: pytest.fail("the hub asked the site"))
    for url in ("https://www.printables.com/model/3161-3d-benchy", "https://makerworld.com/en/models/123-x"):
        r = c.post(f"{L}/from-site", json={"url": url})
        assert r.status_code == 409 and "Download the model there" in r.json()["detail"]
        assert c.get(f"{L}/known", params={"url": url}).json()["can_fetch"] is False
    assert c.post(f"{L}/from-site", json={"url": "javascript:alert(1)"}).status_code == 400
    r = c.post(f"{L}/from-site", json={"url": THING})
    assert r.status_code == 409 and "needs an account" in r.json()["detail"]


def test_what_a_3mf_says_about_its_maker_comes_along(c, fake):
    data = _threemf(Title="Vase &amp; lid", Designer="Bea", License="CC BY")
    fake.files.append({"id": 9, "filename": "vase.3mf", "created_at": "2026-12-28T11:00:00"})
    assert c.post(f"{L}/files", files={"file": ("vase.3mf", data)}).status_code == 200
    f = next(x for x in c.get(f"{L}/files").json()["files"] if x["id"] == 9)
    assert f["from"]["title"] == "Vase & lid" and f["from"]["designer"] == "Bea" and f["from"]["license"] and f["from"]["site"] is None
    assert c.post(f"{L}/files", files={"file": ("odd.3mf", b"no zip at all")}).status_code == 200


def test_what_left_the_library_is_forgotten_with_its_pictures(c, fake, thing):
    from pathlib import Path
    from app.config import settings
    from app.db import SessionLocal
    from app.services import library_site
    out = _run(c.post(f"{L}/from-site", json={"url": THING}).json()["job_id"])
    ids = [f["id"] for f in out["files"]]
    with SessionLocal() as db:
        p = Path(settings().data_dir) / library_site.origins(db)[ids[0]].pictures[0]
        library_site.forget_gone(db, [f for f in fake.files if f["id"] != ids[0]])
        assert p.is_file() and ids[0] not in library_site.origins(db)
        library_site.forget_gone(db, [f for f in fake.files if f["id"] not in ids])
        assert not p.exists()
        db.commit()


def test_a_file_can_be_taken_along(c, fake):
    import httpx
    said = {}

    def farm(req):
        said["path"] = req.url.path
        return httpx.Response(404 if "/2/" in req.url.path else 200, content=b"solid a\nendsolid a\n")
    fake.client = httpx.Client(transport=httpx.MockTransport(farm), base_url="http://farm")
    r = c.get(f"{L}/files/1/download")
    assert r.status_code == 200 and r.content == b"solid a\nendsolid a\n" and said["path"].endswith("/library/files/1/download")
    assert r.headers["content-disposition"] == "attachment; filename*=UTF-8''Desk_hook.stl" and r.headers["content-length"] == "19"
    assert c.get(f"{L}/files/2/download").status_code == 404 and c.get(f"{L}/files/999/download").status_code == 404
