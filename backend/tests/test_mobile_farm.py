"""Running the farm from the phone app (routers/mobile_farm.py, services/phone_controls.py), against a farm that records
what it is asked to do. No printer is involved."""
import copy
import json

import pytest
from fastapi.testclient import TestClient

from app.clients.base import ApiError
from app.services import phone_controls as pc

M = "/api/mobile/v1"
BUSY = "has a print on it"


def _tray(n, kind=None, col=None, remain=0, **more):
    return {"id": n, "tray_type": kind, "tray_sub_brands": kind and f"{kind} Basic", "tray_color": col, "remain": remain, **more}


H2C = {"id": 10, "name": "H2C", "model": "H2C", "connection_type": "bambu", "nozzle_count": 2, "controls": {"home": True, "temperature": True, "gcode": True}}
MK4S = {"id": 3, "name": "MK4S", "model": None, "connection_type": "prusalink", "nozzle_count": 1, "controls": {"home": False, "temperature": False, "gcode": False}}
U1 = {"id": 9, "name": "U1", "model": "Snapmaker U1", "connection_type": "klipper", "nozzle_count": 1, "controls": {"home": True, "temperature": True, "gcode": True}}
H3C = {"id": 8, "name": "H3C", "model": "N10", "connection_type": "bambu", "nozzle_count": 1, "controls": {"home": True, "temperature": True, "gcode": True}}
IDLE = {"connected": True, "state": "IDLE", "temperatures": {"nozzle": 40.4, "nozzle_target": 0, "nozzle_2": 210.0, "nozzle_2_target": 210, "bed": 60, "bed_target": 60, "chamber": 33, "chamber_target": 0},
        "ams": [{"id": 0, "humidity": 12, "temp": 17.2, "module_type": "n3f", "ams_type": 3, "dry_status": 0, "dry_time": 0, "dry_sf_reason": [],
                 "tray": [_tray(0, "PLA", "D02727FF", 100), _tray(1, "PETG", "688197FF", 40), _tray(2), _tray(3)]},
                {"id": 128, "module_type": "n3s", "ams_type": 4, "is_ams_ht": True, "dry_status": 2, "dry_time": 95, "dry_filament": "ASA", "dry_target_temp": 80, "tray": [_tray(0, "ASA", "111111FF", 70)]}],
        "vt_tray": [_tray(254, "PETG", "F72323FF"), _tray(255, "", "00000000")], "tray_now": 1, "active_extruder": 0, "cooling_fan_speed": 13, "big_fan1_speed": 0, "big_fan2_speed": 0, "left_aux_fan_speed": None,
        "speed_level": 2, "airduct_mode": 0, "supports_drying": True, "supports_drying_while_printing": True, "supports_chamber_heater": True, "signed_control": True, "developer_mode": False,
        "printable_objects_count": 3}
PRINTING = {**IDLE, "state": "RUNNING", "subtask_name": "Raizer_BL"}
PAUSED = {**PRINTING, "state": "PAUSE"}
OBJECTS = {"objects": [{"id": 101, "name": "Wall side", "x": 40, "y": 220, "skipped": False}, {"id": 102, "name": "Spacer", "x": 220, "y": 90, "skipped": False},
                       {"id": 103, "name": "Slide", "x": 130, "y": 155, "skipped": True}], "is_printing": True, "bbox_all": [40, 90, 220, 220]}


class Farm:
    kind = "openprinthq"

    def __init__(self):
        self.printers, self.status, self.calls = [H2C, MK4S, U1, H3C], {10: IDLE, 3: {"connected": True, "state": "IDLE", "temperatures": {"nozzle": 23.7, "bed": 21}}, 9: {}, 8: {}}, []
        self.answers = {"/printers/10/print/objects": OBJECTS}
        self.raises = {}

    def describe(self):
        return {"kind": self.kind, "label": "Farm", "capabilities": []}

    def _printers_raw(self):
        return self.printers

    def _by_name(self, name):
        for x in self.printers:
            if x["name"].lower() == name.lower():
                return x
        raise ApiError("openprinthq", 404, f"no printer named {name}")

    def delete_library_file(self, i):
        self.calls.append(("DELETE", f"/library/files/{i}", None, None))

    def request(self, method, path, **kw):
        self.calls.append((method, path, kw.get("json"), kw.get("params")))

        class R:
            content, headers = b"\x89PNG", {"content-type": "image/png"}
        return R()

    def e(self, method, path, **kw):
        self.calls.append((method, path, kw.get("json"), kw.get("params")))
        if (method, path) in self.raises:
            raise self.raises[(method, path)]
        if method == "GET":
            if path.endswith("/status") and path.startswith("/printers/"):
                return copy.deepcopy(self.status[int(path.split("/")[2])])
            if path in self.answers:
                return copy.deepcopy(self.answers[path])
            if path.startswith("/smart-plugs/by-printer/"):
                return None
            raise AssertionError(path)
        return self.answers.get(f"{method} {path}", {"ok": True})

    def did(self, *skip):
        """Everything it was told to do, reads left out."""
        return [c[1:] for c in self.calls if c[0] != "GET"]


@pytest.fixture
def farm(env, monkeypatch):
    from app import clients
    from app.routers import mobile_library
    f = Farm()
    monkeypatch.setattr(mobile_library, "farm_client", lambda: f)
    monkeypatch.setattr(clients, "farm", lambda: f)
    return f


@pytest.fixture
def c(farm):
    from app.main import app
    return TestClient(app)


def _as(monkeypatch, *perms):
    from app import auth
    real = auth._perms
    monkeypatch.setattr(auth, "_perms", lambda p: real(list(perms)))


def _only(monkeypatch, *keys):
    from app.services import printer_access
    monkeypatch.setattr(printer_access, "allowed", lambda db, p: set(keys))


# ---------------------------------------------------------------- controls

def test_a_bambu_printer_says_what_can_be_set(c, farm):
    d = c.get(f"{M}/printers/H2C/controls").json()
    assert [(t["key"], t["label"], t["now"], t["target"], t["max"], t["can_set"]) for t in d["temps"]] == [
        ("nozzle:1", "Left nozzle", 40, 0, 320, True), ("nozzle:0", "Right nozzle", 210, 210, 320, True), ("bed", "Bed", 60, 60, 140, True), ("chamber", "Chamber", 33, 0, 65, True)]
    assert [(f["key"], f["percent"]) for f in d["fans"]] == [("part", 13), ("aux", 0), ("chamber", 0)]
    assert (d["speed"], d["air"], d["printing"], d["objects"], d["note"], d["power"]) == (None, "cooling", False, 0, None, None)
    a, ht = d["filament"]["units"]
    assert [(s["label"], s["tray"], s["material"], s["loaded"]) for s in a["slots"]] == [("A1", 0, "PLA", False), ("A2", 1, "PETG", True), ("A3", 2, None, False), ("A4", 3, None, False)]
    assert (ht["label"], ht["slots"][0]["tray"], ht["dry"]["on"], ht["dry"]["minutes_left"], ht["dry"]["max"]) == ("AMS HT A", 128, True, 95, 85) and ht["slots"][0]["label"] == "HT-A"
    assert a["dry"]["suggest"] == {"filament": "PLA", "temp": 45, "hours": 12}, "PETG's 65 °C would soften the PLA beside it"
    assert [(s["label"], s["tray"]) for s in d["filament"]["outside"]] == [("Outside, left", 254)] and d["filament"]["loaded"] == "A2"
    assert [r["key"] for r in d["motion"]["calibrate"]] == ["bed_leveling", "vibration", "motor_noise", "nozzle_offset", "high_temp_heatbed"]
    assert [s["name"] for s in d["motion"]["sides"]] == ["Left", "Right"] and d["motion"]["side"] == 0
    farm.status[10] = PRINTING
    d = c.get(f"{M}/printers/h2c/controls").json()
    assert (d["speed"]["level"], d["printing"], d["objects"], d["job"]) == (2, True, 3, "Raizer_BL")


def test_other_printers_show_only_what_they_take(c, farm):
    d = c.get(f"{M}/printers/MK4S/controls").json()
    assert all(not t["can_set"] for t in d["temps"]) and [t["label"] for t in d["temps"]] == ["Nozzle", "Bed"]
    assert d["fans"] == [] and d["air"] is None and not d["motion"]["move"] and not d["motion"]["home"] and d["motion"]["calibrate"] == [] and not d["filament"]["can_load"]
    farm.status[9] = {"connected": True, "state": "IDLE", "temperatures": {"nozzle": 24, "nozzle_target": 0, "tool1": 25, "tool1_target": 0, "bed": 22}, "klipper_controls": {"extruders": ["extruder", "extruder1"]},
                      "airduct_mode": 0, "cooling_fan_speed": 0, "supports_drying": True}
    d = c.get(f"{M}/printers/U1/controls").json()
    assert [(t["key"], t["label"]) for t in d["temps"]] == [("nozzle:0", "Tool 1"), ("nozzle:1", "Tool 2"), ("bed", "Bed")]
    assert d["fans"] == [] and d["air"] is None and d["motion"]["move"] and d["motion"]["sides"] == [] and d["motion"]["calibrate"] == []
    farm.status[8] = {"connected": False}
    d = c.get(f"{M}/printers/H3C/controls").json()
    assert (d["online"], d["temps"], d["motion"], d["filament"]) == (False, [], None, None)
    farm.status[8] = {**IDLE, "signed_control": False}
    assert "Developer Mode" in c.get(f"{M}/printers/H3C/controls").json()["note"]


def test_the_rack_of_an_h3c(farm):
    s = {"connected": True, "state": "FINISH", "tray_now": 255, "supports_drying": True, "ams": [{"id": 32, "ams_type": 6, "tray": [_tray(0, "PLA", "0178BFFF"), _tray(5, "PLA", "FFFFFFFF")]}],
         "vt_tray": [_tray(247, "TPU", "951751FF"), _tray(255, "PLA", "111111FF"), _tray(250)], "nozzle_rack": [{"addr_id": 1, "nozzle_diameter": "0.4", "filament_color": "B39B84FF"}, {"addr_id": 0, "nozzle_diameter": "0.4"}]}
    f = pc.filament(H3C, s)
    assert [x["tray"] for x in f["units"][0]["slots"]] == [28, 33] and f["units"][0]["label"] == "AMS 3H" and f["units"][0]["dry"]
    assert [(x["label"], x["tray"], x["loaded"]) for x in f["outside"]] == [("Hotend 1", 255, False), ("Hotend 9", 247, False)], "255 is also what a printer says when nothing is loaded"
    assert [h["name"] for h in pc.hotends(s)] == ["Hotend 1", "Hotend 2"]


def test_temperatures_fans_speed_and_air(c, farm):
    ok = lambda path, body: c.post(f"{M}/printers/H2C/{path}", json=body)  # noqa: E731
    assert ok("temperature", {"key": "nozzle:1", "target": 215}).status_code == 200
    assert ok("temperature", {"key": "bed", "target": 0}).status_code == 200
    assert ok("fan", {"fan": "chamber", "percent": 40}).status_code == 200
    assert ok("air", {"mode": "heating"}).status_code == 200
    assert farm.did() == [("/printers/10/temperature/nozzle", None, {"target": 215, "nozzle": 1}), ("/printers/10/temperature/bed", None, {"target": 0}),
                          ("/printers/10/fan-speed", None, {"fan": "chamber", "speed": 40}), ("/printers/10/airduct-mode", None, {"mode": "heating"})]
    farm.calls.clear()
    assert "up to 140" in ok("temperature", {"key": "bed", "target": 200}).json()["detail"]
    assert ok("temperature", {"key": "nozzle:5", "target": 200}).status_code == 400
    assert ok("fan", {"fan": "aux2", "percent": 40}).status_code == 400
    assert ok("speed", {"level": 3}).status_code == 409, "it takes a speed only while it prints"
    assert c.post(f"{M}/printers/MK4S/temperature", json={"key": "bed", "target": 60}).status_code == 400
    assert c.post(f"{M}/printers/MK4S/air", json={"mode": "heating"}).status_code == 400
    farm.status[10] = PRINTING
    r = ok("temperature", {"key": "bed", "target": 0})
    assert r.status_code == 409 and BUSY in r.json()["detail"] and farm.did() == []
    assert ok("temperature", {"key": "bed", "target": 65, "confirm": True}).status_code == 200
    assert ok("speed", {"level": 1}).status_code == 200
    assert farm.did()[-1] == ("/printers/10/print-speed", None, {"mode": 1})


# ---------------------------------------------------------------- nothing moves under a print

@pytest.mark.parametrize("state", [PRINTING, PAUSED, {**IDLE, "state": "PREPARE"}])
def test_a_printer_with_a_job_on_it_does_not_move_load_home_or_calibrate(c, farm, state):
    farm.status[10] = state
    for path, body in (("move", {"axis": "x", "mm": 10}), ("move", {"axis": "z", "mm": -1}), ("extrude", {"mm": 10}), ("home", {}), ("calibrate", {"routines": ["bed_leveling"]}),
                       ("filament/load", {"tray": 0}), ("filament/unload", {})):
        r = c.post(f"{M}/printers/H2C/{path}", json=body)
        assert r.status_code == 409 and BUSY in r.json()["detail"], path
    assert farm.did() == []


def test_moving_takes_only_the_steps(c, farm):
    go = lambda path, body, who="H2C": c.post(f"{M}/printers/{who}/{path}", json=body)  # noqa: E731
    assert go("move", {"axis": "x", "mm": -10}).status_code == 200 and go("move", {"axis": "y", "mm": 1}).status_code == 200 and go("move", {"axis": "z", "mm": -1}).status_code == 200
    assert farm.did() == [("/printers/10/xy-jog", None, {"x": -10, "y": 0}), ("/printers/10/xy-jog", None, {"x": 0, "y": 1}), ("/printers/10/bed-jog", None, {"distance": -1})]
    farm.calls.clear()
    for bad in ({"axis": "z", "mm": -50}, {"axis": "x", "mm": 100}, {"axis": "x", "mm": 0}):
        assert go("move", bad).status_code == 400
    assert go("move", {"axis": "e", "mm": 1}).status_code == 422
    assert go("move", {"axis": "x", "mm": 1}, "MK4S").status_code == 400
    farm.status[10] = {"connected": False}
    assert go("move", {"axis": "x", "mm": 1}).status_code in (400, 409)
    assert farm.did() == []


def test_extruding_needs_a_hot_nozzle_on_that_side(c, farm):
    go = lambda body: c.post(f"{M}/printers/H2C/extrude", json=body)  # noqa: E731
    r = go({"mm": 10, "side": 1})
    assert r.status_code == 409 and "40 °C" in r.json()["detail"] and farm.did() == []
    assert go({"mm": -10, "side": 0}).status_code == 200
    assert farm.did() == [("/printers/10/extruder-jog", None, {"distance": -10})], "the right side is the one in use already"
    farm.calls.clear()
    farm.status[10] = {**IDLE, "temperatures": {**IDLE["temperatures"], "nozzle": 220}}
    assert go({"mm": 25, "side": 1}).status_code == 200
    assert [x[0] for x in farm.did()] == ["/printers/10/select-extruder", "/printers/10/extruder-jog"]
    assert go({"mm": 300}).status_code == 400


def test_home_asks_which_hotend(c, farm):
    farm.status[8] = {**IDLE, "nozzle_rack": [{"addr_id": 2, "nozzle_diameter": "0.4"}]}
    assert c.post(f"{M}/printers/H3C/home", json={}).json()["ok"] is True
    farm.raises[("POST", "/printers/8/home-axes")] = ApiError("openprinthq", 409, '{"detail":{"code":"hotend_needed","message":"Pick one","hotends":[{"addr')   # cut short, as the client does
    r = c.post(f"{M}/printers/H3C/home", json={})
    assert r.status_code == 200 and r.json()["needs_hotend"] and r.json()["hotends"][0]["hotend"] == 2
    farm.raises.clear()
    farm.calls.clear()
    c.post(f"{M}/printers/H3C/home", json={"hotend": 2})
    assert farm.did() == [("/printers/8/home-axes", None, {"axes": "all", "hotend": 2})]
    assert c.post(f"{M}/printers/MK4S/home", json={}).status_code == 400


def test_calibrating(c, farm):
    assert c.post(f"{M}/printers/H2C/calibrate", json={"routines": ["bed_leveling", "nozzle_offset"]}).status_code == 200
    assert farm.did() == [("/printers/10/calibration", None, {"bed_leveling": "true", "nozzle_offset": "true"})]
    assert c.post(f"{M}/printers/H2C/calibrate", json={"routines": ["format_disk"]}).status_code == 400
    assert c.post(f"{M}/printers/U1/calibrate", json={"routines": ["bed_leveling"]}).status_code == 400


# ---------------------------------------------------------------- skipping, filament, drying

def test_skipping_an_object(c, farm):
    d = c.get(f"{M}/printers/H2C/objects").json()
    assert [(o["id"], o["x"], o["y"], o["skipped"]) for o in d["objects"]] == [(101, 0, 1, False), (102, 1, 0, False), (103, .5, .5, True)] and d["ratio"] == 1.385
    skip = lambda *ids: c.post(f"{M}/printers/H2C/objects/skip", json={"ids": list(ids)})  # noqa: E731
    assert skip(101).status_code == 409, "it is not printing"
    farm.status[10] = PRINTING
    farm.calls.clear()
    assert skip(103).status_code == 409 and skip(999).status_code == 409
    assert "stop the print" in skip(101, 102).json()["detail"] and farm.did() == []
    assert skip(101).json() == {"skipped": [101]} and farm.did() == [("/printers/10/print/skip-objects", [101], None)]


def test_objects_without_places():
    assert pc.objects({"objects": [{"id": 1, "name": None}], "bbox_all": None})["objects"] == [{"id": 1, "name": "Object 1", "skipped": False, "x": None, "y": None}]
    assert pc.objects({})["objects"] == []
    one = pc.objects({"objects": [{"id": 1, "x": 5, "y": 5}]})
    assert (one["objects"][0]["x"], one["ratio"]) == (.5, 1.0)


def test_loading_and_unloading(c, farm):
    go = lambda what, body: c.post(f"{M}/printers/H2C/filament/{what}", json=body)  # noqa: E731
    assert go("load", {"tray": 128}).status_code == 200 and go("unload", {"tray": 1}).status_code == 200 and go("unload", {}).status_code == 200
    assert farm.did() == [("/printers/10/ams/load", None, {"tray_id": 128}), ("/printers/10/ams/unload", None, {"tray_id": 1}), ("/printers/10/ams/unload", None, None)]
    assert "empty" in go("load", {"tray": 2}).json()["detail"] and go("load", {"tray": 77}).status_code == 409
    assert c.post(f"{M}/printers/MK4S/filament/unload", json={}).status_code == 400


def test_a_slot_that_is_fed_by_hand_is_not_loaded_from_the_phone(c, farm):
    """An AMS-B and the holders of an H3C or P3C: the printer can't pull their filament in, and 255 would even mean "unload"."""
    farm.status[8] = {**IDLE, "tray_now": 255, "ams": [{"id": 32, "ams_type": 6, "tray": [_tray(0, "PLA", "0178BFFF")]}, {"id": 33, "ams_type": 7, "tray": [_tray(1, "PETG", "FFFFFFFF")]}],
                      "vt_tray": [_tray(255, "PLA", "111111FF"), _tray(247, "TPU", "951751FF")]}
    f = c.get(f"{M}/printers/H3C/controls").json()["filament"]
    assert [(x["tray"], x["by_hand"]) for x in [y for u in f["units"] for y in u["slots"]] + f["outside"]] == [(28, False), (38, True), (255, True), (247, True)]
    for tray in (38, 247, 255):
        for what in ("load", "unload"):
            r = c.post(f"{M}/printers/H3C/filament/{what}", json={"tray": tray})
            assert r.status_code == 400 and "by itself" in r.json()["detail"], (what, tray)
    assert farm.did() == []
    assert c.post(f"{M}/printers/H3C/filament/load", json={"tray": 28}).status_code == 200


def test_drying(c, farm):
    start = lambda **b: c.post(f"{M}/printers/H2C/drying/start", json={"unit": 0, "temp": 45, "hours": 8, **b})  # noqa: E731
    assert start().status_code == 200
    assert farm.did() == [("/printers/10/drying/start", None, {"ams_id": 0, "temp": 45, "duration": 8, "filament": "PLA", "rotate_tray": "false"})]
    assert "drying already" in start(unit=128).json()["detail"] and "up to 65" in start(temp=80).json()["detail"] and start(unit=4).status_code == 400
    farm.status[10] = {**PRINTING, "supports_drying_while_printing": False}
    assert "not printing" in start().json()["detail"]
    farm.status[10] = {**IDLE, "ams": [{**IDLE["ams"][0], "dry_sf_reason": [3]}]}
    assert "outlet" in start().json()["detail"]
    farm.status[10] = PRINTING
    farm.calls.clear()
    assert c.post(f"{M}/printers/H2C/drying/stop", json={"unit": 128}).status_code == 200, "stopping it is fine during a print"
    assert farm.did() == [("/printers/10/drying/stop", None, {"ams_id": 128})]
    farm.answers["/settings/"] = {"queue_drying_enabled": False, "ambient_drying_enabled": True, "ambient_drying_sustained_minutes": 15}
    assert c.get(f"{M}/drying").json() == {"between_prints": False, "wait_for_it": False, "when_idle": True, "while_printing": False, "humid_minutes": 15, "may": {"change": True}}
    farm.calls.clear()
    assert c.put(f"{M}/drying", json={"between_prints": True}).status_code == 200 and farm.did() == [("/settings/", {"queue_drying_enabled": True}, None)]
    assert c.put(f"{M}/drying", json={}).status_code == 400


# ---------------------------------------------------------------- the plug

def test_the_plug_asks_before_it_ends_a_print(c, farm):
    farm.answers.update({"/smart-plugs/by-printer/10": {"id": 5, "name": "H2C plug", "plug_type": "homeassistant", "controls_printer_power": True},
                         "/smart-plugs/5/status": {"state": "ON", "reachable": True, "device_name": "h2c.switch", "energy": {"power": 180.5, "today": 1.2}}})
    cold = {**IDLE, "temperatures": {**IDLE["temperatures"], "nozzle_2": 30}}
    farm.status[10] = cold
    g = c.get(f"{M}/printers/H2C/controls").json()["power"]
    assert (g["on"], g["watts"], g["device"], g["warning"]) == (True, 180.5, "h2c.switch", None)
    off = lambda **b: c.post(f"{M}/printers/H2C/power", json={"on": False, **b})  # noqa: E731
    farm.calls.clear()
    assert off().status_code == 200 and farm.did() == [("/smart-plugs/5/control", {"action": "off"}, None)]
    farm.calls.clear()
    farm.status[10] = {**PAUSED}
    assert "cannot be resumed" in off().json()["detail"]
    farm.status[10] = IDLE
    assert "210 °C" in off().json()["detail"] and farm.did() == []
    assert off(confirm=True).status_code == 200 and len(farm.did()) == 1
    farm.answers["/smart-plugs/by-printer/10"]["plug_type"] = "mqtt"
    assert off(confirm=True).status_code == 400
    assert c.post(f"{M}/printers/MK4S/power", json={"on": True}).status_code == 404


# ---------------------------------------------------------------- the queue

def _q(i, prio=50, pos=0, **more):
    return {"id": i, "status": "pending", "priority": prio, "position": pos, "printer_id": 10, "printer_name": "H2C", "library_file_name": f"f{i}.3mf", **more}


def test_the_order_of_the_queue(c, farm):
    farm.answers["/queue/"] = [_q(7, status="printing"), _q(1, 75, 5), _q(2, 50, 1), _q(3, 50, 2), _q(4, 25, 3)]
    farm.answers["/queue/"][0]["status"] = "printing"
    order = lambda ids, moved: c.put(f"{M}/queue/order", json={"ids": ids, "moved": moved})  # noqa: E731
    assert order([1, 3, 2, 4], 3).json() == {"ok": True, "priority": 50, "changed_priority": False}
    assert farm.did() == [("/queue/reorder", {"items": [{"id": 1, "position": 1}, {"id": 3, "position": 2}, {"id": 2, "position": 3}, {"id": 4, "position": 4}]}, None)]
    farm.calls.clear()
    assert order([4, 1, 2, 3], 4).json()["priority"] == 75, "past a high job it has to be high too, or the farm would start the other first"
    assert farm.did()[0] == ("/queue/4", {"priority": 75}, None)
    assert order([2, 3, 4, 1], 1).json()["priority"] == 25, "and moved down it takes the priority of the one above"
    farm.calls.clear()
    assert c.post(f"{M}/queue/3/next").json()["priority"] == 75
    assert farm.did()[-1][1]["items"][0] == {"id": 3, "position": 1} and [x["id"] for x in farm.did()[-1][1]["items"]] == [3, 1, 2, 4]
    assert order([7, 1], 7).status_code == 409, "a printing job has no place to move to"


def test_moving_leaves_other_peoples_jobs_where_they_are(c, farm, monkeypatch):
    farm.answers["/queue/"] = [_q(1, pos=1), _q(2, pos=2, printer_id=8, printer_name="H3C"), _q(3, pos=3)]
    _only(monkeypatch, "10")
    assert c.put(f"{M}/queue/order", json={"ids": [3, 1], "moved": 3}).status_code == 200
    assert [x["id"] for x in farm.did()[-1][1]["items"]] == [3, 2, 1]
    assert c.post(f"{M}/queue/2/next").status_code == 409


def test_the_queue_says_what_is_held_and_in_which_place(c, farm):
    from app.db import session_scope
    from app.models import FarmJob
    farm.answers["/queue/"] = [_q(9001, 50, 2), _q(9002, 50, 1, manual_start=True)]
    with session_scope() as db:
        for i in (9001, 9002):
            db.add(FarmJob(external_id=str(i), name=f"f{i}", status="queued", printer_name="H2C", priority=50, source="openprinthq"))
    try:
        jobs = [j for j in c.get(f"{M}/queue").json()["jobs"] if j["external_id"] in ("9001", "9002")]
        assert [(j["external_id"], j["position"], j["held"]) for j in jobs] == [("9002", 1, True), ("9001", 2, False)]
    finally:
        with session_scope() as db:
            for j in db.query(FarmJob).filter(FarmJob.external_id.in_(("9001", "9002"))):
                db.delete(j)


def test_giving_a_waiting_job_to_another_printer(c, farm, monkeypatch):
    second = {**H2C, "id": 11, "name": "H2C-2"}
    farm.printers = [H2C, second, MK4S, H3C]
    farm.answers.update({"/queue/": [_q(1, library_file_id=40, sliced_for_model="H2C", nozzle_diameter=0.4, plate_id=2), _q(2, status="printing"), _q(3, sliced_for_model="H2C", variants=[{"library_file_id": 1}])],
                         "/library/files/40/filament-requirements": {"filaments": [{"slot_id": 1, "type": "PLA", "nozzle_id": 0, "group_id": 0, "group": {"nozzle_diameter": "0.4", "volume_type": "Standard"}}]},
                         "/printers/10/nozzles": {}, "/printers/11/nozzles": {}, "/printers/3/nozzles": {}, "/printers/8/nozzles": {}})
    farm.answers["/queue/"][1]["status"] = "printing"
    d = c.get(f"{M}/queue/1/printers").json()
    assert [(x["name"], x["fits"], x["why"]) for x in d["printers"]] == [
        ("H2C", True, None), ("H2C-2", True, None), ("MK4S", False, "This was sliced for the H2C, not for MK4S"), ("H3C", False, "This was sliced for the H2C, not for H3C")]
    assert (d["printer"], d["any"]) == (10, {"can": True, "model": "H2C"})
    go = lambda i, to: c.post(f"{M}/queue/{i}/printer", json={"printer_id": to})  # noqa: E731
    farm.calls.clear()
    r = go(1, 3)
    assert (r.status_code, r.json()["detail"], farm.did()) == (409, "This was sliced for the H2C, not for MK4S", []), "it stays where it was"
    assert go(1, 11).json() == {"ok": True, "printer": "H2C-2", "any": None}
    assert farm.did() == [("/queue/1", {"printer_id": 11, "target_model": None, "target_group_id": None}, None)]
    farm.calls.clear()
    assert go(1, 10).status_code == 200 and farm.did() == [], "it is there already"
    assert go(1, None).json()["any"] == "H2C" and farm.did() == [("/queue/1", {"printer_id": None, "target_model": "H2C", "target_group_id": None}, None)]
    assert go(2, 11).status_code == 409 and go(3, 11).status_code == 409 and go(1, 99).status_code == 404
    farm.answers["/printers/11/nozzles"] = {"nozzles": [{"extruder_index": 0, "diameter_mm": 0.8, "source": "printer"}]}
    assert go(1, 11).status_code == 409, "the wrong nozzle"
    farm.answers["/printers/11/nozzles"] = {}
    farm.raises[("PATCH", "/queue/1")] = ApiError("openprinthq", 409, "dispatching")
    assert go(1, 11).json()["detail"] == "The farm is starting this job right now, so it can't be moved"
    _only(monkeypatch, "10")
    assert go(1, 11).status_code == 404 and go(1, None).status_code == 409


def _ready(farm, *printers, waits=True):
    """What the farm says of job 1's printers, and whether it waits for a cleared plate."""
    farm.answers["/queue/1/preflight"] = {"printers": [{"printer_id": i, "name": n, "eligible": not why, "reasons": why} for i, n, why in printers]}
    farm.answers["/settings/"] = {"require_plate_clear": waits}


def test_releasing_a_held_job(c, farm):
    farm.answers["/queue/"] = [_q(1, manual_start=True)]
    _ready(farm, (10, "H2C", []))
    go = lambda **b: c.post(f"{M}/queue/1/release", json=b)  # noqa: E731
    farm.raises[("POST", "/queue/1/start")] = ApiError("openprinthq", 409, json.dumps({"detail": {"code": "insufficient_filament", "deficit": [{"slot_id": 1, "filament_type": "PLA", "required_grams": 120.4, "remaining_grams": 60}]}}))
    r = go()
    assert r.status_code == 409 and r.json()["detail"] == "Not enough filament: PLA needs 120 g, 60 g left"
    farm.raises.clear()
    farm.calls.clear()
    assert go(anyway=True).status_code == 200 and farm.did() == [("/queue/1/start", None, {"skip_filament_check": "true"})]


def test_releasing_onto_a_plate_that_is_not_cleared(c, farm):
    """OPHQ-386: with the wait for a cleared plate off, the farm would start it on the last print."""
    farm.answers["/queue/"] = [_q(1, manual_start=True)]
    go = lambda **b: c.post(f"{M}/queue/1/release", json=b)  # noqa: E731
    _ready(farm, (10, "H2C", ["plate not cleared"]), (11, "H2C-2", ["busy"]), waits=False)
    r = go(yes=[])
    assert (r.status_code, r.json()["detail"]["ask"], farm.did()) == (409, "plate", []), "nothing starts before the answer"
    assert r.json()["detail"]["detail"] == "The plate of H2C isn't marked as cleared. The print would start on top of what is still there"
    assert go(yes=[], anyway=True).json()["detail"]["ask"] == "plate", "a yes about filament is none about the plate"
    assert go(yes=["printers"]).status_code == 409 and farm.did() == []
    farm.raises[("POST", "/queue/1/start")] = ApiError("openprinthq", 409, json.dumps({"detail": {"code": "insufficient_filament", "deficit": [{"slot_id": 1, "filament_type": "PLA", "required_grams": 120.4, "remaining_grams": 60}]}}))
    r = go(yes=["plate"])
    assert (r.status_code, r.json()["detail"]) == (409, {"detail": "Not enough filament: PLA needs 120 g, 60 g left", "ask": "filament"}), "and the other way round"
    farm.raises.clear()
    farm.calls.clear()
    assert go(yes=["plate"]).status_code == 200 and farm.did() == [("/queue/1/start", None, None)]
    _ready(farm, (10, "H2C", ["plate not cleared"]))
    assert go(yes=[]).status_code == 200, "the farm waits for the plate itself"
    _ready(farm, (10, "H2C", ["plate not cleared"]), (11, "H2C-2", []), waits=False)
    assert go(yes=[]).status_code == 200, "a printer with a clear plate takes it"
    _ready(farm, (10, "H2C", ["Plate not cleared"]), (11, "H2C-2", ["plate not cleared"]), waits=False)
    assert go(yes=[]).json()["detail"]["detail"].startswith("The plates of H2C and H2C-2 aren't marked")


def test_an_older_app_cannot_release_past_the_plate(c, farm):
    farm.answers["/queue/"] = [_q(1, manual_start=True)]
    _ready(farm, (10, "H2C", ["plate not cleared"]), waits=False)
    for b in ({}, {"anyway": True}):
        r = c.post(f"{M}/queue/1/release", json=b)
        said = r.json()["detail"]["detail"]
        assert r.status_code == 409 and "It stays held. Clear the plate first" in said, b
        assert "filament" not in said, "on that word it would offer to release it anyway"
    assert farm.did() == []
    _ready(farm, (10, "H2C", ["plate not cleared", "missing filament: PETG"]), waits=False)
    ask = lambda **b: c.post(f"{M}/queue/1/release", json=b).json()["detail"]["ask"]  # noqa: E731
    assert (ask(), ask(anyway=True)) == ("printers", "plate"), "its yes to one question isn't one to the plate"
    assert (ask(yes=[]), ask(yes=["printers"]), farm.did()) == ("printers", "plate", []), "nor is a newer app's"
    assert c.post(f"{M}/queue/1/release", json={"yes": ["printers", "plate"]}).status_code == 200


def test_releasing_a_job_no_printer_can_take(c, farm, monkeypatch):
    farm.answers["/queue/"] = [_q(1, manual_start=True)]
    go = lambda **b: c.post(f"{M}/queue/1/release", json=b)  # noqa: E731
    _ready(farm, (10, "H2C", ["busy", "missing filament: PETG"]), (11, "H2C-2", ["offline"]))
    assert go(yes=[]).json()["detail"] == {"detail": "No printer can take it right now. H2C: missing filament: PETG; H2C-2: offline", "ask": "printers"}
    assert go().status_code == 409 and farm.did() == []
    assert go(yes=["printers"]).status_code == 200 and farm.did() == [("/queue/1/start", None, None)]
    farm.calls.clear()
    assert go(anyway=True).status_code == 200, "an older app asked its one question"
    _only(monkeypatch, "10")
    assert go(yes=[]).json()["detail"]["detail"].endswith("right now. H2C: missing filament: PETG"), "another team's printer isn't named"
    farm.raises[("GET", "/queue/1/preflight")] = ApiError("openprinthq", 500, "down")
    farm.calls.clear()
    assert go(yes=[]).status_code == 502 and farm.did() == [], "a job that couldn't be looked at isn't released"


# ---------------------------------------------------------------- projects

def _with_project(farm):
    files = [{"id": 40, "filename": "riser_plate_1.gcode.3mf", "sliced": True, "sliced_for_model": "H2C", "print_time_seconds": 3600, "filament_used_grams": 40.0},
             {"id": 41, "filename": "riser.3mf", "sliced": False, "is_project_file": True}, {"id": 42, "filename": "old.gcode", "sliced": True, "sliced_for_model": None}]
    farm.answers.update({
        "/projects/": [{"id": 1, "name": "Riser", "status": "active", "completed_count": 2}, {"id": 2, "name": "Shelf", "status": "archived"}, {"id": 3, "name": "T", "is_template": True}],
        "/projects/1": {"id": 1, "name": "Riser", "stats": {"completed_prints": 2, "total_print_time_hours": 5.5}},
        "/projects/1/versions": {"versions": [{"folder_id": 90, "name": "v2", "created_at": "2026-12-01T10:00:00", "files": files}]},
        "/projects/1/bom": [{"id": 5, "name": "M3 screw", "quantity_needed": 8, "quantity_acquired": 4}],
        "/projects/1/queue": [_q(1)], "/library/files/40/plates": {"plates": [{"index": 1, "name": "Left", "has_thumbnail": True}, {"index": 2}]},
        "POST /queue/": {"id": 77}})


def test_projects(c, farm):
    _with_project(farm)
    assert [x["name"] for x in c.get(f"{M}/projects").json()["projects"]] == ["Riser"]
    d = c.get(f"{M}/projects/1").json()
    f = d["versions"][0]["files"]
    assert [(x["id"], x["title"], len(x["plates"]), [q["name"] for q in x["printers"]]) for x in f] == [(40, "riser plate 1", 2, ["H2C"]), (42, "old", 0, ["H2C", "MK4S", "U1", "H3C"])]
    assert (d["versions"][0]["models"], d["parts"][0]["have"], d["jobs"][0]["printer"], d["versions"][0]["at"]) == (1, 4, "H2C", "2026-12-01T10:00:00Z")
    assert c.get(f"{M}/projects/1/versions/90").json()["name"] == "v2" and c.get(f"{M}/projects/1/versions/9").status_code == 404
    farm.calls.clear()
    assert c.patch(f"{M}/projects/1/parts/5", json={"have": 8}).status_code == 200 and farm.did() == [("/projects/1/bom/5", {"quantity_acquired": 8}, None)]


def test_queueing_a_project(c, farm, monkeypatch):
    _with_project(farm)
    go = lambda **b: c.post(f"{M}/projects/1/queue", json={"plates": [{"file_id": 40, "plate": 2}], **b})  # noqa: E731
    assert go(printer_id=10, copies=2, hold=True).json() == {"queued": 1, "failed": []}
    assert farm.did() == [("/queue/", {"library_file_id": 40, "project_id": 1, "quantity": 2, "plate_id": 2, "manual_start": True, "printer_id": 10}, None)]
    farm.calls.clear()
    assert go().json()["queued"] == 1 and farm.did()[0][1]["target_model"] == "H2C"
    farm.calls.clear()
    assert "sliced for H2C" in go(printer_id=3).json()["detail"]
    assert "choose one" in go(plates=[{"file_id": 42}]).json()["detail"]
    assert go(plates=[{"file_id": 41}]).status_code == 404 and farm.did() == [], "a model that is not sliced cannot be queued"
    _only(monkeypatch, "10")
    assert go().status_code == 400


# ---------------------------------------------------------------- the library

def test_collections_and_removing_files(c, farm, monkeypatch):
    from app.routers import mobile_farm
    listed = [{"id": 1, "filename": "Desk_hook.stl", "created_at": "2026-12-20T10:00:00", "tags": [{"id": 4, "name": "Shop"}]}, {"id": 2, "filename": "b.3mf", "created_at": "2026-12-19T10:00:00"},
              {"id": 3, "filename": "c.3mf", "created_at": "2026-12-18T10:00:00"}]
    farm.answers.update({"/library/files?include_root=false": listed, "/library/tags": [{"id": 4, "name": "Shop", "file_count": 1}], "/queue/": [_q(1, library_file_id=2)], "POST /library/tags": {"id": 6, "name": "Gifts"}})
    d = c.get(f"{M}/library/files").json()
    assert d["collections"] == [{"id": 4, "name": "Shop", "count": 1}] and [f["collections"] for f in d["files"]] == [[4], [], []] and d["may"]["remove"]
    assert c.post(f"{M}/library/collections", json={"name": "  Gifts "}).json() == {"id": 6, "name": "Gifts", "count": 0}
    farm.calls.clear()
    c.post(f"{M}/library/collections/4/files", json={"ids": [2, 3]})
    c.post(f"{M}/library/collections/4/files", json={"ids": [1], "put_in": False})
    assert [x[1]["action"] for x in farm.did()] == ["add", "remove"] and farm.did()[0][1]["file_ids"] == [2, 3]
    monkeypatch.setattr(mobile_farm, "_known", lambda db: {"3": {"model_id": 1, "code": "AP-1", "name": "Vase"}})
    farm.calls.clear()
    r = c.post(f"{M}/library/remove", json={"ids": [1, 2, 3, 99]}).json()
    assert r["removed"] == [1] and [k["why"] for k in r["kept"]] == ["a job in the queue needs it", "it belongs to AP-1 Vase", "it is not in the library any more"]
    assert farm.did() == [("/library/files/1", None, None)]
    assert c.delete(f"{M}/library/collections/4").status_code == 200


# ---------------------------------------------------------------- timelapses and history

ARCHIVES = [{"id": 98, "print_name": "Riser_plate_1", "printer_id": 10, "timelapse_path": "archive/98/video.mp4", "thumbnail_path": "t.png", "completed_at": "2026-12-19T10:00:00"},
            {"id": 97, "print_name": "Old", "printer_id": 8, "timelapse_path": "archive/97/video.avi", "completed_at": "2026-12-20T10:00:00"}, {"id": 96, "print_name": "None", "printer_id": 10, "timelapse_path": None}]


def test_timelapses_play_in_parts(c, farm, monkeypatch):
    farm.answers.update({"/archives/": ARCHIVES, "/archives/98": ARCHIVES[0], "/archives/97": ARCHIVES[1], "/archives/96": ARCHIVES[2]})
    asked = []

    class Stream:
        status_code = 200

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def iter_bytes(self, n):
            yield b"0123456789"

    farm.client = type("C", (), {"stream": lambda self, m, path: asked.append(path) or Stream()})()
    t = c.get(f"{M}/timelapses").json()["timelapses"]
    assert [(x["id"], x["title"], x["printer"], x["plays"]) for x in t] == [(97, "Old", "H3C", False), (98, "Riser plate 1", "H2C", True)]
    r = c.get(f"{M}/timelapses/98/video", headers={"Range": "bytes=2-5"})
    assert (r.status_code, r.content, r.headers["content-type"], r.headers["content-range"]) == (206, b"2345", "video/mp4", "bytes 2-5/10")
    assert c.get(f"{M}/timelapses/98/video").content == b"0123456789" and len(asked) == 1, "kept, not fetched for every part"
    assert c.get(f"{M}/timelapses/96/video").status_code == 404
    _only(monkeypatch, "8")
    assert c.get(f"{M}/timelapses/98/video").status_code == 404 and [x["id"] for x in c.get(f"{M}/timelapses").json()["timelapses"]] == [97]
    assert c.get(f"{M}/prints/98/picture").status_code == 404 and c.get(f"{M}/prints/97/picture").status_code == 200


def test_history_adds_up(c, farm, monkeypatch):
    def x(i, status, pid=10, **more):
        return {"id": i, "archive_id": i, "print_name": " Vase ", "printer_id": pid, "printer_name": "Old name", "status": status, "started_at": "2026-12-20T10:00:00", "completed_at": f"2026-12-{10 + i}T10:00:00",
                "duration_seconds": 3600, "filament_type": "PLA", "filament_used_grams": 20.0, "cost": .5, "filament_color": "#112233,#FFFFFF", "photos": ["finish_1.jpg"], "thumbnail_path": "t", **more}
    farm.answers.update({"/print-log/": {"items": [x(1, "completed"), x(2, "failed"), x(3, "cancelled", 8), x(4, "completed", 77, printer_name="MK3S")]}, "/settings/ui-flags": {"currency": "EUR"}})
    d = c.get(f"{M}/history?days=30").json()
    assert [(p["id"], p["result"], p["printer"], p["title"]) for p in d["prints"]] == [(4, "done", "MK3S", "Vase"), (3, "stopped", "H3C", "Vase"), (2, "failed", "H2C", "Vase"), (1, "done", "H2C", "Vase")]
    assert d["total"] == {"prints": 4, "done": 2, "failed": 1, "stopped": 1, "hours": 4.0, "grams": 80, "cost": 2.0, "success": 67} and d["currency"] == "EUR"
    assert d["printers"][0]["name"] == "H2C" and d["materials"] == [{"name": "PLA", "grams": 80}] and d["prints"][0]["photo"] == "finish_1.jpg" and d["prints"][0]["colors"] == ["#112233", "#FFFFFF"]
    assert "date_from" in farm.calls[0][3]
    c.get(f"{M}/history?days=0&printer=H2C")
    assert any(k[1] == "/print-log/" and k[3] == {"printer_id": 10, "limit": 500, "offset": 0} for k in farm.calls)
    _only(monkeypatch, "8")
    assert c.get(f"{M}/history").json()["total"]["prints"] == 1 and c.get(f"{M}/history?printer=H2C").status_code == 404
    farm.answers["/archives/3"] = {"id": 3, "printer_id": 8}
    assert c.get(f"{M}/prints/3/photos/finish_1.jpg").status_code == 200 and c.get(f"{M}/prints/3/photos/..%2Fx.jpg").status_code == 404


# ---------------------------------------------------------------- several at once

def test_closing_several_at_once(c, farm):
    from app.db import session_scope
    from app.models import Alert, MaintTask
    from app.services import alert_inbox
    with session_scope() as db:
        alerts = [alert_inbox.record(db, "print_done", f"t{i}", "m", None, f"bulk:{i}", {}, False).id for i in range(3)]
        tasks = [MaintTask(printer_name="H2C", title=f"Oil {i}", state="open") for i in range(3)]
        db.add_all(tasks)
        db.flush()
        tasks = [t.id for t in tasks]
    assert c.post(f"{M}/bulk/alerts/dismiss", json={"ids": alerts[:2] + [99999]}).json() == {"done": alerts[:2], "failed": [{"id": 99999, "why": "no such alert"}]}
    r = c.post(f"{M}/bulk/maintenance", json={"ids": tasks[:2], "action": "done", "notes": "all oiled"}).json()
    assert r == {"done": tasks[:2], "failed": []}
    assert c.post(f"{M}/bulk/maintenance", json={"ids": tasks, "action": "dismiss"}).json()["done"] == tasks[2:]
    assert c.post(f"{M}/bulk/maintenance", json={"ids": tasks, "action": "done"}).status_code == 409
    with session_scope() as db:
        assert [db.get(Alert, i).state for i in alerts] == ["dismissed", "dismissed", "open"]
        assert [db.get(MaintTask, i).state for i in tasks] == ["done", "done", "dismissed"]


def test_several_alarms(c, farm, monkeypatch):
    from app.routers import mobile_control
    did = []

    class Alarms:
        kind = "openprinthq"

        def alarm(self, i):
            if i == 9:
                raise ApiError("openprinthq", 404, "gone")
            return {"id": i, "printer_id": 10, "printer_name": "H2C", "message": "m", "code": "x"}

        def ack_alarm(self, i, by):
            did.append(("ack", i))

        def dismiss_alarm(self, i, by):
            did.append(("dismiss", i))
    monkeypatch.setattr(mobile_control, "_farm", lambda: Alarms())
    assert c.post(f"{M}/bulk/alarms", json={"ids": [1, 2, 9, 1], "action": "dismiss"}).json() == {"done": [1, 2], "failed": [{"id": 9, "why": "Alarm not found"}]}
    assert c.post(f"{M}/bulk/alarms", json={"ids": [1], "action": "ack"}).status_code == 200 and did == [("dismiss", 1), ("dismiss", 2), ("ack", 1)]
    assert c.post(f"{M}/bulk/alarms", json={"ids": [1], "action": "suppress"}).status_code == 422


# ---------------------------------------------------------------- who may

def test_who_may(c, farm, monkeypatch):
    _as(monkeypatch, "view")
    assert c.get(f"{M}/printers/H2C/controls").json()["may"] == {"control": False}
    for path, body in (("printers/H2C/move", {"axis": "x", "mm": 1}), ("printers/H2C/power", {"on": True}), ("printers/H2C/objects/skip", {"ids": [1]}), ("printers/H2C/filament/load", {"tray": 0}),
                       ("queue/1/next", None), ("library/remove", {"ids": [1]}), ("bulk/alarms", {"ids": [1], "action": "ack"}), ("bulk/alerts/dismiss", {"ids": [1]})):
        assert c.post(f"{M}/{path}", json=body).status_code in (403, 409), path
    assert farm.did() == []


def test_someone_who_may_order_the_queue(c, farm, monkeypatch):
    farm.answers["/queue/"] = [_q(1)]
    _as(monkeypatch, "view", "farm_queue")
    assert c.post(f"{M}/queue/1/next").status_code == 200 and c.post(f"{M}/library/remove", json={"ids": [1]}).status_code == 403
    assert [x[0] for x in farm.did()] == ["/queue/reorder"]


def test_a_printer_outside_the_list_does_not_exist(c, farm, monkeypatch):
    _only(monkeypatch, "8")
    for path in ("printers/H2C/controls", "printers/H2C/objects"):
        assert c.get(f"{M}/{path}").status_code == 404
    assert c.post(f"{M}/printers/H2C/temperature", json={"key": "bed", "target": 0}).status_code == 404
    assert c.put(f"{M}/drying", json={"when_idle": True}).status_code == 403 and farm.did() == []


def test_the_app_is_told_what_this_hub_has(c, farm):
    assert {"controls", "queue_order", "projects", "history"} <= set(c.get(f"{M}/me").json()["features"])


def test_a_camera_picture_can_be_asked_for_smaller(c, monkeypatch):
    import io
    from PIL import Image
    from app.routers import mobile
    buf = io.BytesIO()
    Image.new("RGB", (1920, 1080), "#336699").save(buf, "JPEG")

    class Farm:
        pictures = [buf.getvalue()]

        def snapshot(self, name):
            return self.pictures[0]
    monkeypatch.setattr(mobile, "_farm", Farm)
    monkeypatch.setattr(mobile.printer_access, "require", lambda *a: None)

    def size(q=""):
        r = c.get(f"/api/mobile/v1/printers/Maple/snapshot{q}")
        assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg", r.text
        return Image.open(io.BytesIO(r.content)).size
    assert size() == (1920, 1080) and size("?w=640") == (640, 360) and size("?w=1920") == (1920, 1080)
    assert c.get("/api/mobile/v1/printers/Maple/snapshot?w=5").status_code == 422
    Farm.pictures = [b"\xff\xd8 half a picture"]
    assert c.get("/api/mobile/v1/printers/Maple/snapshot?w=640").content == Farm.pictures[0]


def test_an_order_says_how_far_each_item_has_printed(c):
    from app.db import session_scope
    from app.models import FarmJob, Order, OrderLine
    from app.tenant import use_team
    jobs = {"g6a": ("completed", 1, 100, "Maple"), "g6b": ("printing", 1, 50, "Birch"), "g6c": ("queued", 2, None, None),
            "g6d": ("completed", 1, 100, "Maple"), "g6e": ("failed", 1, 30, "Cedar")}
    with session_scope() as db, use_team(1):
        o = Order(number="G6-1", status="processing")
        o.lines = [OrderLine(name="Vase", qty=2, farm_job_ids=["g6a", "g6b"]), OrderLine(name="Hook", qty=2, farm_job_ids=["g6c"]),
                   OrderLine(name="Bin", qty=1, farm_job_ids=["g6d"]), OrderLine(name="Clip", qty=1, farm_job_ids=["g6e"]),
                   OrderLine(name="Stand", qty=1)]
        db.add(o)
        for i, (st, n, far, on) in jobs.items():
            db.add(FarmJob(external_id=i, name=i, status=st, quantity=n, progress=far, printer_name=on))
        from datetime import datetime, timezone
        o.routed_at = datetime.now(timezone.utc)
        db.flush()
        oid = o.id
    lines = {ln["name"]: ln["print"] for ln in c.get(f"/api/mobile/v1/orders/{oid}").json()["lines"]}
    assert lines["Vase"] == {"state": "printing", "done": 1, "of": 2, "percent": 75, "printers": ["Birch"]}
    assert lines["Hook"] == {"state": "waiting", "done": 0, "of": 2, "percent": 0, "printers": []}
    assert lines["Bin"]["state"] == "done" and lines["Bin"]["percent"] == 100
    assert lines["Clip"]["state"] == "stopped"
    assert lines["Stand"] == {"state": "not_sent", "done": 0, "of": 0, "percent": 0, "printers": []}
