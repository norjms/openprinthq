"""Finding, adding and setting up printers from the app, against a farm that records what it is asked to do."""
import pytest

from app.clients.base import ApiError
from test_mobile_farm import H2C, MK4S, M, _as, _only, c, farm  # noqa: F401

NEW = {"kind": "klipper", "name": "Voron", "address": "192.168.7.20"}


@pytest.fixture
def setup(farm):  # noqa: F811
    farm.printers = [{**H2C, "ip_address": "192.168.7.10", "serial_number": "01S00A", "access_code": "hidden-code", "external_camera_url": "rtsp://u:pw@cam/1"},
                     {**MK4S, "ip_address": "192.168.7.11", "serial_number": "prusalink:1", "moonraker_port": 80}]
    farm.answers["/printers/"] = farm.printers
    farm.answers["POST /printers/probe"] = {"ok": True}
    farm.answers["POST /printers/"] = {"id": 12, "name": "Voron", "access_code": "hidden-code"}
    return farm


def test_kinds_and_the_network_to_look_on(c, setup):  # noqa: F811
    r = c.get(f"{M}/printer-kinds").json()
    assert r["network"] == "192.168.7.0/24" and {k["key"] for k in r["kinds"]} >= {"bambu", "klipper", "prusalink"}


def test_a_kind_nobody_has_tried_says_so(c, setup):  # noqa: F811
    k = {x["key"]: x for x in c.get(f"{M}/printer-kinds").json()["kinds"]}
    assert {n for n, x in k.items() if x["tested"]} == {"bambu", "klipper", "prusalink"}
    assert k["duet"]["label"] == "Duet (not tested yet)" and k["duet"]["note"].startswith("Not tested yet")
    assert k["octoprint"]["note"].startswith("The key is made in OctoPrint") and "Not tested yet" in k["octoprint"]["note"]
    assert "Only the Snapmaker U1" in k["klipper"]["note"] and k["klipper"]["label"] == "Klipper"
    setup.answers["POST /printers/probe"] = {"ok": False, "suggestions": [{"connection_type": "duet", "port": 80}]}
    assert "Duet on port 80" in c.post(f"{M}/printers", json=NEW).json()["detail"]


def test_looking_stays_on_a_network_of_your_own(c, setup):  # noqa: F811
    for bad in ("8.8.8.0/24", "127.0.0.0/24", "169.254.1.0/24", "10.0.0.0/8", "printers"):
        assert c.post(f"{M}/printer-finder", json={"network": bad}).status_code == 422, bad
    assert setup.did() == []
    assert c.post(f"{M}/printer-finder", json={"network": "192.168.7.5/24"}).json()["network"] == "192.168.7.0/24"
    assert [x[0] for x in setup.did()] == ["/discovery/scan", "/discovery/klipper/scan", "/discovery/others/scan"]


def test_found_leaves_out_what_the_farm_has(c, setup):  # noqa: F811
    a = setup.answers
    for at in ("", "/klipper", "/others"):
        a[f"/discovery{at}/scan/status"] = {"running": at == "/others", "scanned": 10, "total": 254}
    a["/discovery/printers"] = [{"serial": "01s00a", "name": "H2C", "ip_address": "192.168.7.99"}, {"serial": "01P", "name": "P1S", "ip_address": "192.168.7.30", "model": "P1S"}]
    a["/discovery/klipper/printers"] = [{"serial": "", "name": "voron", "ip_address": "192.168.7.20"}]
    a["/discovery/others/printers"] = [{"serial": "", "name": "voron", "ip_address": "192.168.7.20", "connection_type": "octoprint", "port": 80},
                                       {"serial": "", "name": "MK4S", "ip_address": "192.168.7.11", "connection_type": "prusalink", "port": 80}]
    r = c.get(f"{M}/printer-finder").json()
    assert (r["running"], r["scanned"], r["total"]) == (True, 30, 762)
    assert [(x["kind"], x["address"], x["serial"]) for x in r["found"]] == [("bambu", "192.168.7.30", "01P"), ("klipper", "192.168.7.20", None)]


def test_add_checks_first_and_answers_no_code(c, setup):  # noqa: F811
    r = c.post(f"{M}/printers", json={**NEW, "code": "k-1", "location": " Shelf "})
    assert r.status_code == 200 and r.json() == {"id": 12, "name": "Voron"}
    assert setup.did() == [("/printers/probe", {"ip_address": NEW["address"], "connection_type": "klipper", "port": 7125}, None),
                           ("/printers/", {"connection_type": "klipper", "name": "Voron", "ip_address": NEW["address"], "moonraker_port": 7125,
                                           "moonraker_api_key": "k-1", "location": "Shelf"}, None)]


def test_one_that_does_not_answer_waits_for_a_yes(c, setup):  # noqa: F811
    setup.answers["POST /printers/probe"] = {"ok": False, "suggestions": [{"connection_type": "octoprint", "port": 5000}]}
    r = c.post(f"{M}/printers", json=NEW)
    assert r.status_code == 409 and "OctoPrint on port 5000" in r.json()["detail"]
    assert c.post(f"{M}/printers", json={**NEW, "anyway": True}).status_code == 200


@pytest.mark.parametrize("change,code", [({"name": "h2c"}, 409), ({"kind": "bambu"}, 422), ({"kind": "prusalink"}, 422), ({"address": "http://x/"}, 422), ({"kind": "laser"}, 422)])
def test_what_is_missing_is_said(c, setup, change, code):  # noqa: F811
    assert c.post(f"{M}/printers", json={**NEW, **change}).status_code == code
    assert not [x for x in setup.did() if x[0] == "/printers/"]


def test_setup_never_shows_a_code(c, setup):  # noqa: F811
    r = c.get(f"{M}/printers/H2C/setup")
    assert r.status_code == 200 and "hidden-code" not in r.text and "rtsp" not in r.text and r.json()["code"] == "access_code"
    setup.answers["PATCH /printers/10"] = {**setup.printers[0], "notes": "Nozzle changed"}
    r = c.patch(f"{M}/printers/H2C/setup", json={"notes": "Nozzle changed", "code": "12345678", "camera_rotation": 180})
    assert r.json()["notes"] == "Nozzle changed" and "12345678" not in r.text and "hidden-code" not in r.text
    assert setup.did() == [("/printers/10", {"notes": "Nozzle changed", "camera_rotation": 180, "access_code": "12345678"}, None)]
    assert c.patch(f"{M}/printers/H2C/setup", json={}).status_code == 400
    assert c.patch(f"{M}/printers/H2C/setup", json={"name": "mk4s"}).status_code == 409


def test_groups(c, setup, monkeypatch):  # noqa: F811
    g = {"id": 1, "name": "Big ones", "description": None, "color": "#4f8a6d", "printers": [{"id": 10, "name": "H2C"}, {"id": 3, "name": "MK4S"}]}
    setup.answers["/printer-groups"], setup.answers["POST /printer-groups"], setup.answers["PUT /printer-groups/1"] = [g], g, g
    assert c.get(f"{M}/printer-groups").json()["groups"][0]["printers"] == [{"id": 10, "name": "H2C"}, {"id": 3, "name": "MK4S"}]
    body = {"name": "Big ones", "printer_ids": [10, 3]}
    assert c.post(f"{M}/printer-groups", json=body).status_code == 200 and c.put(f"{M}/printer-groups/1", json=body).status_code == 200
    assert c.delete(f"{M}/printer-groups/1").json() == {"ok": True}
    _only(monkeypatch, "10")
    assert c.get(f"{M}/printer-groups").json()["groups"][0]["printers"] == [{"id": 10, "name": "H2C"}]
    assert c.post(f"{M}/printer-groups", json=body).status_code == 403
    assert c.get(f"{M}/printers/MK4S/setup").status_code == 404


def test_only_an_owner_adds(c, setup, monkeypatch):  # noqa: F811
    assert c.get(f"{M}/me").json()["adds_printers"] is True
    from app import auth
    dev = auth._dev_principal
    monkeypatch.setattr(auth, "_dev_principal", lambda db: auth.Principal(**{**dev(db), "role": "member", "platform_admin": False}))
    assert c.get(f"{M}/me").json()["adds_printers"] is False and c.get(f"{M}/printers/H2C/setup").status_code == 200
    for r in (c.get(f"{M}/printer-kinds"), c.get(f"{M}/printer-finder"), c.post(f"{M}/printer-finder", json={"network": "192.168.7.0/24"}), c.post(f"{M}/printers", json=NEW)):
        assert r.status_code == 403
    _as(monkeypatch, "view")
    assert c.get(f"{M}/printers/H2C/setup").status_code == 403


def test_a_farm_that_refuses_says_why(c, setup):  # noqa: F811
    setup.raises[("POST", "/printers/")] = ApiError("openprinthq", 400, "That serial number is in the farm already")
    r = c.post(f"{M}/printers", json=NEW)
    assert r.status_code == 400 and "serial number" in r.json()["detail"]
