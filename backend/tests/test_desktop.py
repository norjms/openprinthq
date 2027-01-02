"""The desktop app: setup codes, signing in through the person's own browser, projects and queueing (routers/desktop.py)."""
import hashlib
import secrets

import pytest

from tests.test_mobile_api import H
from tests.test_signin import client, james, service  # noqa: F401  (fixtures)

D = "/api/mobile/v1/desktop"


@pytest.fixture(autouse=True)
def nobody_tried_before():
    from app.routers import mobile
    mobile._pair_hits.clear()
    yield
    mobile._pair_hits.clear()


def _app(name="Studio Mac"):
    """An installation of the app: its id, its own secret, and the start of a sign-in."""
    c = client()
    c.headers["X-Hub-Instance"] = "app-" + secrets.token_hex(12)
    c.verifier = secrets.token_hex(32)
    c.start = lambda **kw: c.post(f"{D}/signin/start", json={"computer": name, "system": "macOS", "version": "0.1.0",
                                                             "challenge": hashlib.sha256(c.verifier.encode()).hexdigest(), **kw})
    c.poll = lambda ident: c.post(f"{D}/signin/poll", json={"request": ident, "verifier": c.verifier})
    return c


def _connect(james, app=None, **kw):  # noqa: F811
    app = app or _app()
    ident = app.start(**kw).json()["request"]
    r = james.post(f"{D}/signin/{ident}", json={"allow": True})
    assert r.status_code == 200, r.text
    r = app.poll(ident)
    assert r.status_code == 200 and r.json()["state"] == "ready", r.text
    app.headers["Authorization"] = f"Bearer {r.json()['key']}"
    return app


def test_the_code_reads_as_the_app_writes_it():
    from app.routers.desktop import crc16, setup_code
    assert crc16(b"123456789") == 0x29B1
    text = setup_code("https://hub.artisanprints.us", bytes(range(10)))
    assert text.startswith("OPHQ1") and text.isalnum() and text.upper() == text and not set(text[5:]) & set("ILOU")
    assert len(setup_code("http://192.168.1.20:8080", bytes(10))) == 5 + -(-(1 + 10 + 2 + 12 + 2) * 8 // 5)
    with pytest.raises(ValueError):
        setup_code("https://hub.test/below", bytes(10))


def test_a_computer_signs_in_through_the_browser(james):  # noqa: F811
    app = _app()
    r = app.start().json()
    ident = r["request"]
    assert r["page"] == f"/connect?request={ident}" and app.poll(ident).json() == {"state": "pending"}
    look = james.get(f"{D}/signin/{ident}").json()
    assert look["computer"] == "Studio Mac" and look["person"] == james.login and look["answer"] is None
    assert client().get(f"{D}/signin/{ident}").status_code == 401
    assert james.post(f"{D}/signin/{ident}", json={"allow": True}).status_code == 200
    assert james.post(f"{D}/signin/{ident}", json={"allow": False}).status_code == 409
    other = _app()
    assert other.poll(ident).status_code == 403, "somebody who saw the address can't collect the key"
    r = app.poll(ident).json()
    assert r["state"] == "ready" and r["person"] == james.login
    assert app.poll(ident).status_code == 410, "collected once"
    app.headers["Authorization"] = f"Bearer {r['key']}"
    me = app.get(D).json()
    assert me["person"] == james.login and me["may"] == {"save": True, "queue": True}
    assert client().get(D, headers=H(r["key"], "another-installation-x")).status_code == 401, "tied to that installation"
    mine = [c for c in james.get(f"{D}/computers").json()["computers"] if c["name"] == "Studio Mac" and c["person"] == james.login]
    assert len(mine) == 1 and mine[0]["system"] == "macOS"
    assert james.delete(f"{D}/computers/{mine[0]['id']}").status_code == 200
    assert app.get(D).status_code == 401


def test_a_key_cannot_allow_a_computer(james):  # noqa: F811
    app = _connect(james)
    ident = _app().start().json()["request"]
    assert app.post(f"{D}/signin/{ident}", json={"allow": True}).status_code == 403


def test_allowing_a_computer_asks_for_the_password_again_later(service, james):  # noqa: F811
    ident = _app().start().json()["request"]
    service.now += 11 * 60
    r = james.post(f"{D}/signin/{ident}", json={"allow": True})
    assert r.status_code == 403 and r.headers["Sign-In-Again"] == "1"


def test_refusing(james):  # noqa: F811
    app = _app()
    ident = app.start().json()["request"]
    james.post(f"{D}/signin/{ident}", json={"allow": False})
    assert app.poll(ident).status_code == 403


def test_signing_in_again_replaces_the_key_and_signing_out_ends_it(james):  # noqa: F811
    app = _connect(james)
    old = app.headers["Authorization"]
    _connect(james, app)
    assert app.headers["Authorization"] != old and app.get(D).status_code == 200
    assert app.get(D, headers={"Authorization": old}).status_code == 401
    assert app.post(f"{D}/signout").status_code == 200 and app.get(D).status_code == 401


def _secret(text):
    from app.routers.desktop import DIGITS
    bits = "".join(f"{DIGITS.index(x):05b}" for x in text[5:])
    raw = bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits) - 7, 8))
    return raw[1:11].hex()


def _window():
    """The app's own window: a browser with nothing in it."""
    c = client()
    c.go = lambda app, page="/devices": c.get(app.post(f"{D}/web").json()["path"] + f"&next={page}")
    return c


def test_the_apps_window_is_signed_in_and_stays_so(service, james):  # noqa: F811
    app, window = _connect(james), _window()
    assert app.get(D).json()["pages"] is True
    r = window.go(app)
    assert r.status_code == 307 and r.headers["location"] == "/devices" and r.headers["cache-control"] == "no-store"
    assert window.get("/api/me").status_code == 200
    # The person's own browser signs out; the computer is a sign-in of its own.
    service.sessions.pop("cookie-1")
    assert window.get("/api/me").status_code == 200
    # Its session ends after 30 days, and the next address opens another one, as long as it is connected.
    for _ in range(14):
        service.now += 30 * 24 * 3600
        assert window.get("/api/me").status_code == 401
        assert window.go(app).headers["location"] == "/devices"
        assert window.get("/api/me").status_code == 200
    assert len([s for s in service.sessions.values() if s.get("computer")]) == 1, "the one before it is signed out"


def test_a_key_for_a_computer_has_no_end(james):  # noqa: F811
    _connect(james)
    assert [c["expires_at"] for c in james.get(f"{D}/computers").json()["computers"] if c["person"] == james.login] == [None]


def test_steps_that_need_the_password_still_ask_for_it_in_the_window(service, james):  # noqa: F811
    app, window = _connect(james), _window()
    service.now += 11 * 60
    window.go(app)
    r = window.post(f"{D}/codes", json={"hours": 1})
    assert r.status_code == 403 and r.headers["Sign-In-Again"] == "1"


def test_disconnecting_closes_the_window(service, james):  # noqa: F811
    app, window = _connect(james), _window()
    window.go(app)
    late = app.post(f"{D}/web").json()["path"]
    mine = next(c for c in james.get(f"{D}/computers").json()["computers"] if c["person"] == james.login)
    james.delete(f"{D}/computers/{mine['id']}")
    assert window.get("/api/me").status_code == 401
    assert not [s for s in service.sessions.values() if s.get("computer")]
    assert _window().get(late).headers["location"].startswith("/auth/login")
    assert app.post(f"{D}/web").status_code == 401


def test_revoking_the_key_closes_the_window_too(service, james):  # noqa: F811
    app, window = _connect(james), _window()
    window.go(app)
    prefix = app.headers["Authorization"].split("_")[1]
    key = next(k for k in james.get("/api/mobile/v1/keys").json()["keys"] if k["prefix"] == prefix)
    assert james.delete(f"/api/mobile/v1/keys/{key['id']}").status_code == 200
    assert window.get("/api/me").status_code == 401


def test_the_address_works_once_and_for_a_minute(service, james, monkeypatch):  # noqa: F811
    from datetime import timedelta

    from app.routers import desktop
    app = _connect(james)
    path = app.post(f"{D}/web").json()["path"]
    assert _window().get(path).headers["location"] == "/"
    assert _window().get(path).headers["location"].startswith("/auth/login"), "used"
    assert _window().get("/auth/computer?ticket=").headers["location"].startswith("/auth/login")
    path = app.post(f"{D}/web").json()["path"]
    real = desktop.now
    monkeypatch.setattr(desktop, "now", lambda: real() + timedelta(seconds=61))
    assert _window().get(path).headers["location"].startswith("/auth/login"), "too late"


def test_the_window_only_goes_on_to_the_hubs_own_pages(service, james):  # noqa: F811
    app, window = _connect(james), _window()
    for page in ("https://elsewhere.test/", "//elsewhere.test", "/%5Celsewhere.test"):
        assert window.go(app, page).headers["location"] == "/", page


def test_a_new_password_leaves_the_computer_connected(service, james):  # noqa: F811
    """As a phone: the key stands for the person. Every sign-in from before ends, and the next address opens a new one."""
    from app.db import session_scope
    from app.services import signin
    from app.tenant import bind_session
    app, window = _connect(james), _window()
    window.go(app)
    with session_scope() as db:
        bind_session(db, None, True)
        signin.sign_out_everywhere(db, james.login)
    service.now += 2
    assert app.get(D).json()["pages"] is True
    assert window.go(app).headers["location"] == "/devices" and window.get("/api/me").status_code == 200
    r = window.post(f"{D}/codes", json={"hours": 1})
    assert r.status_code == 403 and r.headers["Sign-In-Again"] == "1", "nobody typed the new password here"


def test_somebody_the_sign_in_service_no_longer_knows(service, james):  # noqa: F811
    app, window = _connect(james), _window()
    service.people = set()
    assert window.go(app).headers["location"].startswith("/auth/login") and window.get("/api/me").status_code == 401


def test_a_computer_connected_before_its_key_opened_the_pages(service, james):  # noqa: F811
    """What is kept of a computer is its key and whose it is, from the first version on: nothing to connect again."""
    from app.db import session_scope
    from app.models import DesktopComputer
    from app.tenant import bind_session
    app, window = _connect(james), _window()
    with session_scope() as db:
        bind_session(db, None, True)
        for c in db.query(DesktopComputer):
            c.session_enc = c.ticket_hash = c.ticket_until = None
    assert window.go(app).headers["location"] == "/devices" and window.get("/api/me").status_code == 200


def test_a_phones_key_opens_no_pages(service, james):  # noqa: F811
    key = james.post("/api/mobile/v1/keys", json={"name": "a phone", "scopes": ["read"], "bind_instance": False}).json()["key"]
    assert client().post(f"{D}/web", headers={"Authorization": f"Bearer {key}"}).status_code == 409


def test_a_setup_code_works_for_one_computer(james):  # noqa: F811
    r = james.post(f"{D}/codes", json={"hours": 24}).json()
    assert r["state"] == "waiting" and r["link"].endswith(r["code"])
    secret = _secret(r["code"])
    first, second = _app("One"), _app("Two")
    a, b = first.start(code=secret).json()["request"], second.start(code=secret).json()["request"]
    assert james.get(f"{D}/signin/{a}").json()["code_by"] == james.login
    assert james.post(f"{D}/signin/{a}", json={"allow": True}).status_code == 200
    assert james.post(f"{D}/signin/{b}", json={"allow": True}).status_code == 410
    assert "already used" in _app().start(code=secret).json()["detail"]
    row = next(c for c in james.get(f"{D}/codes").json()["codes"] if c["id"] == r["id"])
    assert row["state"] == "used" and row["computer"] == "One" and "code" not in row


def test_a_canceled_or_unknown_code(james):  # noqa: F811
    r = james.post(f"{D}/codes", json={}).json()
    assert james.delete(f"{D}/codes/{r['id']}").status_code == 200
    assert _app().start(code=_secret(r["code"])).status_code == 410
    assert _app().start(code="00" * 10).status_code == 400


class Farm:
    """The engine, as far as projects go."""
    kind = "openprinthq"

    def __init__(self):
        self.calls, self.deleted, self.next = [], [], 100
        self.needs = [{"slot_id": 1, "type": "PETG", "color": "#2850E0", "nozzle_id": 0}, {"slot_id": 3, "type": "PLA", "color": "#FF9000", "nozzle_id": 1}]
        self.hardware = {}
        self.versions = [{"folder_id": 21, "version": 2, "name": "v2 · Dec 20", "is_version": True, "created_at": "2026-12-20T10:00:00",
                          "files": [{"id": 5, "filename": "Bracket.3mf", "file_size": 10},
                                    {"id": 6, "filename": "Bracket.gcode.3mf", "sliced": True, "sliced_for_model": "H2D"}]},
                         {"folder_id": 20, "version": 1, "name": "v1 · Dec 1", "is_version": True, "created_at": "2026-12-01T10:00:00",
                          "files": [{"id": 4, "filename": "Bracket.stl"}]}]
        self.printers = [{"id": 11, "name": "Big one", "model": "O1D", "connection_type": "bambu"}, {"id": 12, "name": "Small", "model": "N7", "connection_type": "bambu"}]

    def _printers_raw(self):
        return self.printers

    def delete_library_file(self, fid):
        self.deleted.append(fid)

    def add_library_file(self, path, name):
        return {"id": 9, "filename": name}

    def request(self, method, path, **kw):
        if path == "/api/filaments/orca":
            self.calls.append((method, path, kw.get("params")))
            return {"vendor": "OpenPrintHQ", "version": "01.00.00.02", "current": bool(kw.get("params"))}

        class R:
            content = b"PK3mf"
        return R()

    def e(self, method, path, **kw):
        self.calls.append((method, path, kw.get("json")))
        if (method, path) == ("GET", "/projects/"):
            return [{"id": 1, "name": "Bracket", "updated_at": "2026-12-20T10:00:00"}, {"id": 2, "name": "Old", "status": "archived"}]
        if (method, path) == ("GET", "/projects/1"):
            return {"id": 1, "name": "Bracket"}
        if path == "/projects/1/versions" and method == "GET":
            return {"versions": self.versions}
        if path.endswith("/versions") and method == "POST":
            return {"folder_id": 22, "version": 3, "name": "v3 · Dec 25"}
        if (method, path) == ("POST", "/projects/"):
            return {"id": 7, "name": kw["json"]["name"]}
        if path == "/projects/7/versions":
            return {"versions": []}
        if path.startswith("/library/files?folder_id="):
            self.next += 1
            return {"id": self.next, "filename": kw["files"]["file"][0]}
        if path == "/library/files/6/filament-requirements":
            return {"filaments": self.needs}
        if path == "/printers/11/status":
            return {"ams": [{"id": 0, "ams_type": 3, "tray": [{"id": 0, "tray_type": "PLA"}, {"id": 1, "tray_type": None}]},
                            {"id": 2, "ams_type": 3, "tray": [{"id": 1, "tray_type": "PETG"}]}, {"id": 128, "ams_type": 4, "tray": [{"id": 0, "tray_type": "PETG HF"}]}],
                    "vt_tray": [{"id": 254, "tray_type": "PETG"}, {"id": 255, "tray_type": ""}]}
        if path == "/printers/11/nozzles":
            return self.hardware
        if path == "/printers/11/loaded":
            return {"slots": [{"ams_id": 0, "tray_id": 0, "extruders": [0, 1]}, {"ams_id": 2, "tray_id": 1, "extruders": [0, 1]},
                              {"ams_id": 128, "tray_id": 0, "extruders": [0, 1]}, {"ams_id": 255, "tray_id": 0, "extruders": [1]}]}
        if path.startswith("/library/files/"):
            return {5: {"id": 5, "filename": "Bracket.3mf"}, 6: {"id": 6, "filename": "Bracket.gcode.3mf", "sliced": True, "sliced_for_model": "H2D"}}[int(path.rsplit("/", 1)[1])]
        if (method, path) == ("POST", "/queue/"):
            return {"id": 77}
        raise AssertionError((method, path))


@pytest.fixture
def farm(env, monkeypatch):
    from app.routers import mobile_library
    f = Farm()
    monkeypatch.setattr(mobile_library, "farm_client", lambda: f)
    return f


@pytest.fixture
def c(farm):
    from fastapi.testclient import TestClient
    from app.main import app
    return TestClient(app)


def test_the_filaments_come_as_a_vendor_of_the_slicer(c, farm):
    assert c.get(f"{D}/filaments").json() == {"vendor": "OpenPrintHQ", "version": "01.00.00.02", "current": False}
    assert c.get(f"{D}/filaments?have=01.00.00.02").json()["current"] is True
    assert farm.calls == [("GET", "/api/filaments/orca", None), ("GET", "/api/filaments/orca", {"have": "01.00.00.02"})]


def test_projects_and_their_versions(c):
    assert [p["name"] for p in c.get(f"{D}/projects").json()["projects"]] == ["Bracket"]
    d = c.get(f"{D}/projects/1").json()
    assert [v["name"] for v in d["versions"]] == ["v2 · Dec 20", "v1 · Dec 1"] and d["may"] == {"save": True}
    assert [(f["title"], f["kind"]) for f in d["versions"][0]["files"]] == [("Bracket", "project"), ("Bracket", "plate")]
    assert c.get(f"{D}/files/5/download").content == b"PK3mf"
    assert c.get(f"{D}/files/6/download").status_code == 400


def _save(c, **data):
    return c.post(f"{D}/files", data=data, files={"file": ("Bracket.3mf", b"PK")})


def test_saving_makes_a_version_and_keeps_both_when_someone_was_first(c, farm):
    r = _save(c, project_id=1, base_version_id=21).json()
    assert r["version_name"] == "v3 · Dec 25" and r["conflict"] is None and r["project_name"] == "Bracket"
    assert _save(c, project_id=1, base_version_id=20).json()["conflict"] == "v2 · Dec 20"
    # The next save of the same sitting goes into the version it made, in the older file's place.
    r = _save(c, project_id=1, into_version_id=21).json()
    assert r["version_id"] == 21 and farm.deleted == [5]


def test_a_new_project_and_the_library(c, farm):
    r = _save(c, project_name=" Lamp ").json()
    assert r["project_id"] == 7 and r["project_name"] == "Lamp" and r["version_id"] == 22
    assert _save(c).json() == {"file_id": 9, "project_id": None, "project_name": None, "version_id": None, "version_name": None, "conflict": None}
    assert c.post(f"{D}/files", files={"file": ("a.gcode", b"x")}).status_code == 400


def test_queueing(c, farm):
    assert c.post(f"{D}/jobs", json={"file_id": 5}).status_code == 400
    r = c.post(f"{D}/jobs", json={"file_id": 6, "printer_id": 11, "copies": 3, "hold": True, "now": True, "project_id": 1})
    assert r.json() == {"job_id": 77, "printer": "Big one", "held": True}
    assert farm.calls[-1][2] == {"library_file_id": 6, "quantity": 3, "project_id": 1, "manual_start": True, "printer_id": 11}
    assert c.post(f"{D}/jobs", json={"file_id": 6, "printer_id": 12}).status_code == 409
    c.post(f"{D}/jobs", json={"file_id": 6})
    assert farm.calls[-1][2] == {"library_file_id": 6, "quantity": 1, "target_model": "H2D"}


def test_queueing_with_the_spools_someone_picked(c, farm):
    def send(*spools, **more):
        return c.post(f"{D}/jobs", json={"file_id": 6, "printer_id": 11, "now": True, "spools": [dict(zip(("slot", "ams_id", "tray_id"), s)) for s in spools], **more})
    assert c.get(D).json()["spools"] is True
    assert send((1, 2, 1), (3, 0, 0)).status_code == 200
    assert farm.calls[-1][2] == {"library_file_id": 6, "quantity": 1, "insert_at_top": True, "ams_mapping": [9, -1, 0], "printer_id": 11}
    assert send((1, 128, 0), (3, 0, 0)).status_code == 200 and farm.calls[-1][2]["ams_mapping"] == [128, -1, 0]
    # Another material is theirs to pick: the app warned, and the file says how it prints.
    assert c.get(D).json()["any_spool"] is True
    assert send((1, 2, 1), (3, 2, 1)).status_code == 200 and farm.calls[-1][2]["ams_mapping"] == [9, -1, 9]
    assert send((1, 0, 0), (3, 2, 1)).status_code == 200 and farm.calls[-1][2]["ams_mapping"] == [0, -1, 9]
    # Every filament needs a spool that is loaded and reaches its nozzle.
    for spools, said in [([(1, 2, 1)], "Pick a loaded spool for the PLA"), ([(1, 2, 1), (3, 0, 1)], "no longer has"),
                         ([(1, 255, 0), (3, 0, 0)], "doesn't reach the nozzle")]:
        r = send(*spools)
        assert r.status_code in (400, 409) and said in r.json()["detail"]
    assert send((1, 2, 1), (3, 0, 0), printer_id=None).status_code == 400


def test_queueing_with_the_settings_of_the_send_window(c, farm):
    assert c.get(D).json()["settings"] is True
    ask = {"timelapse": "on", "bed_leveling": "auto", "flow_cali": "off", "nozzle_offset_cali": "on"}
    spools = [{"slot": 1, "ams_id": 2, "tray_id": 1}, {"slot": 3, "ams_id": 0, "tray_id": 0}]
    r = c.post(f"{D}/jobs", json={"file_id": 6, "printer_id": 11, "spools": spools, "settled": False, "hotends": {"0": 4, "2": 1}, "settings": ask})
    assert r.status_code == 200 and farm.calls[-1][2] == {
        "library_file_id": 6, "quantity": 1, "ams_mapping": [9, -1, 0], "filament_confirmed": False, "nozzle_rack_choice": {0: 4, 2: 1},
        "bed_levelling": "auto", "flow_cali": "off", "nozzle_offset_cali": "on", "timelapse": True, "printer_id": 11}
    # What isn't asked stays the farm's own default, and any printer of the model takes the settings but no hotends.
    c.post(f"{D}/jobs", json={"file_id": 6, "hotends": {"0": 4}, "settings": {"timelapse": "off"}})
    assert farm.calls[-1][2] == {"library_file_id": 6, "quantity": 1, "timelapse": False, "target_model": "H2D"}
    assert c.post(f"{D}/jobs", json={"file_id": 6, "settings": {"timelapse": "auto"}}).status_code == 422


def _nozzle(size, flow="Standard", **more):
    return {"diameter_mm": size, "volume_type": flow, "source": "mqtt", **more}


H2C = {"nozzles": [_nozzle(0.4, extruder_index=0), _nozzle(0.6, extruder_index=1)], "rack": [_nozzle(0.4, id=16), _nozzle(0.6, "High Flow", id=21), {"id": 18}]}


def test_a_print_now_needs_the_nozzles_it_was_sliced_for(c, farm):
    from app.services.filament_mapping import nozzle_problem

    def need(kind, side, size, flow="Standard", group=0):
        return {"type": kind, "nozzle_id": side, "group_id": group, "group": {"on_rack": side == 0, "nozzle_diameter": size, "volume_type": flow}}
    left, right = need("PLA", 1, "0.60"), need("PETG", 0, "0.60", "High Flow", 1)
    assert nozzle_problem("H2C", [right, left], H2C) is None
    assert nozzle_problem("H2C", [need("PETG", 0, "0.60"), left], H2C) == \
        "H2C has no 0.6 mm standard flow nozzle on the right or in its rack, which the PETG was sliced for"
    assert nozzle_problem("H2C", [need("PLA", 1, "0.40")], H2C) == "H2C has no 0.4 mm standard flow nozzle on the left, which the PLA was sliced for"
    # Every group takes a nozzle of its own, and two filaments of one group share theirs.
    more = need("ABS", 0, "0.60", "High Flow", 2)
    assert "no free 0.6 mm high flow nozzle" in nozzle_problem("H2C", [right, more], H2C)
    assert nozzle_problem("H2C", [right, {**more, "group_id": 1}], H2C) is None
    # One nozzle goes by the file's own size, and a nozzle nobody reported is not judged.
    one = {"nozzles": [_nozzle(0.4, extruder_index=0)]}
    assert nozzle_problem("P2S", [{"type": "PLA"}], one, 0.4) is None and nozzle_problem("P2S", [{"type": "PLA"}], one) is None
    assert nozzle_problem("P2S", [{"type": "PLA"}], one, 0.6) == "P2S has no 0.6 mm nozzle, which the PLA was sliced for"
    one["nozzles"][0]["source"] = "default"
    assert nozzle_problem("U1", [{"type": "PLA"}], one, 0.6) is None

    farm.needs = [{**need("PLA", 1, "0.40"), "slot_id": 3}]
    farm.hardware = H2C
    r = c.post(f"{D}/jobs", json={"file_id": 6, "printer_id": 11, "now": True})
    assert r.status_code == 409 and "0.4 mm standard flow nozzle on the left" in r.json()["detail"]
    # The queue takes it: the nozzle can be changed before its turn comes.
    assert c.post(f"{D}/jobs", json={"file_id": 6, "printer_id": 11}).status_code == 200


def test_the_farms_numbers_for_loaded_slots():
    from app.services.filament_mapping import spools
    tray = [{"id": 2, "tray_type": "PLA"}]
    got = spools({"ams": [{"id": 3, "ams_type": 1, "tray": tray}, {"id": 32, "ams_type": 6, "tray": tray}, {"id": 33, "ams_type": 7, "tray": tray}, {"id": 6, "ams_type": 5, "tray": tray}],
                  "vt_tray": [{"id": i, "tray_type": "PLA"} for i in (247, 253, 254, 255)]})
    assert {k: v["gid"] for k, v in got.items()} == {(3, 2): 14, (32, 2): 30, (33, 2): 39, (6, 2): 26, (255, 2): 247, (255, 8): 253, (255, 0): 254, (255, 1): 255}
