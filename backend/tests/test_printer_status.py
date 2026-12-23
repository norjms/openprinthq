"""What a printer shows as its error (services/printer_status.py): words, only for what the farm says is active now, not
for hidden or internal codes, and maintenance reminders as Upkeep tasks."""
import pytest

from app.services import printer_status as ps

CAMERA = "0C00010000020014"        # "Nozzle Camera is malfunctioning"
FEED = "0702200000020025"          # "AMS C slot 1 feed resistance is too high"
INTERNAL = "0500060000020006"      # Bambu lists it without text


def alarm(code, at, severity="serious", source="bambu", message="HMS text", **more):
    return {"id": 1, "source": source, "code": code[:4] + "_" + code[-4:] if len(code) == 16 else code,
            "full_code": code if len(code) == 16 else None, "severity": severity, "message": message, "first_seen": at, **more}


def printer(state="pause", busy=True, alarms=(), codes=(), **more):
    return {"name": "H2C", "family": "bambu", "model": "H2C", "state": state, "busy": busy, "online": True,
            "error": codes[0] if codes else None, "_codes": list(codes), "_alarms": None if alarms is None else list(alarms),
            "_fault_model": "31B", **more}


H2D = printer("finish", False, None, ["0501040000030002"], name="H2D")


@pytest.fixture
def kv(monkeypatch):
    store = {}
    monkeypatch.setattr(ps, "setting", lambda db, k, default=None: store.get(k, default))
    monkeypatch.setattr(ps, "set_setting", lambda db, k, v: store.__setitem__(k, v))
    return store


@pytest.fixture
def tasks(monkeypatch):
    made = []

    class T:
        def __init__(self, n):
            self.id, self.created_by = n, "printer"

    def mx(db, printer, code, message):
        made.append((printer, code, message))
        return T(len(made))

    monkeypatch.setattr(ps, "_mx_task", mx)
    return made


def one(p):
    return ps.annotate(None, [p])[0]


def test_the_h2c_of_december_22(kv, tasks):
    """It reported four codes; the first was one Bambu has no text for, and the phone showed that number."""
    kv["active_alarms"] = {"h2c": {INTERNAL: {"message": "", "at": "2026-11-16T00:00:00+00:00"}}}
    p = one(printer(codes=[INTERNAL, "0C00010000020015", CAMERA, FEED],
                    alarms=[alarm(CAMERA, "2026-12-22T08:00:00"), alarm(FEED, "2026-12-22T12:47:33")]))
    assert p["error"] == "AMS C slot 1 feed resistance is too high"
    assert p["error_action"].startswith("Please") and p["error"] in p["error_message"]
    assert p["error_code"] == "0702-2000-0002-0025" and p["reported_code"] == FEED and p["error_severity"] == "serious"
    assert [a["title"] for a in p["alerts"]] == ["AMS C slot 1 feed resistance is too high", "Nozzle Camera is malfunctioning"]
    assert p["state"] == "pause" and p["busy"] and not [k for k in p if k.startswith("_")]


def test_an_internal_code_alone_is_no_error(kv, tasks):
    p = one(printer(codes=[INTERNAL], alarms=[alarm(INTERNAL, "2026-12-22T08:00:00")]))
    assert p["error"] is None and p["alerts"] == []


def test_nothing_active_is_no_error_and_the_last_job_reads_idle(kv, tasks):
    p = one(printer("failed", False, [], [FEED]))
    assert p["error"] is None and p["state"] == "idle" and p["last_result"] == "failed" and p["reported_code"] == FEED


def test_a_warning_stops_nothing_unless_the_printer_is_paused(kv, tasks):
    row = [alarm(CAMERA, "2026-12-22T08:00:00", "warning")]
    assert one(printer("running", True, row))["error"] is None and one(printer("running", True, row))["alerts"]
    assert one(printer("idle", False, row))["error"] is None
    assert one(printer("pause", True, row))["error"] == "Nozzle Camera is malfunctioning"
    assert one(printer("idle", False, [alarm(CAMERA, "x", "serious")]))["error"]
    assert one(printer("running", True, [alarm(CAMERA, "x", "serious")]))["error"] is None
    assert one(printer("running", True, [alarm(CAMERA, "x", "fatal")]))["error"]


def test_other_makes_read_the_same_way(kv, tasks):
    p = one(printer("failed", False, [alarm("print_error", "x", source="klipper", message="Heater extruder not heating at expected rate")],
                    name="Voron", family="klipper", model="Voron 2.4", _fault_model="Voron 2.4"))
    assert "nozzle" in p["error"].lower() and p["error_code"] is None and "print_error" not in p["error_message"].lower()
    p = one(printer("pause", True, [alarm("attention", "x", "warning", "prusalink", "The printer needs attention (filament runout, MMU or a detected crash); resume it at the printer")],
                    name="MK4S", family="prusalink", model="MK4S", _fault_model="MK4S"))
    assert "attention" in p["error"].lower() and "screen" in p["error_message"]


def test_an_engine_without_a_feed_goes_by_its_webhooks(kv, tasks):
    p = printer("failed", False, None, ["HMS_0C00_0100_0002_0014"])
    assert one(p)["error"] is None and one(p)["state"] == "idle"
    ps.alarm_raised(None, "H2C", "HMS_0C00_0100_0002_0014", "camera")
    assert one(p)["error"] == "Nozzle Camera is malfunctioning" and one(p)["state"] == "failed"
    ps.alarm_cleared(None, "h2c", "0C00-0100-0002-0014")
    assert one(p)["error"] is None


def test_an_alarm_raised_long_ago_and_never_cleared_is_forgotten(kv, tasks):
    kv["active_alarms"] = {"h2c": {CAMERA: {"message": "", "at": "2026-01-01T00:00:00+00:00"}}}
    assert ps.active(None, "H2C") == {}
    ps.alarm_raised(None, "X1", FEED, "")
    assert set(kv["active_alarms"]) == {"x1"}


def test_clearing_without_a_code_clears_the_printer(kv, tasks):
    ps.alarm_raised(None, "H2C", CAMERA, "")
    ps.alarm_cleared(None, "H2C")
    assert kv["active_alarms"] == {}


def test_a_hidden_code_is_never_an_error(kv, tasks):
    p = printer(alarms=[alarm(CAMERA, "x")])
    ps.hide(None, "HMS_0C00_0100_0002_0014", "H2C", "james")
    assert one(p)["error"] is None and one(p)["error_hidden"] is True
    assert one({**p, "name": "H2S"})["error"]                        # hidden for H2C only
    assert ps.hidden_list(None)[0]["message"].startswith("Nozzle Camera")
    assert ps.unhide(None, CAMERA) is True and ps.hidden_list(None) == []


def test_an_error_without_a_code_can_be_hidden_by_its_words(kv, tasks):
    row = alarm("print_error", "x", source="klipper", message="Heater extruder not heating at expected rate")
    other = alarm("print_error", "x", source="klipper", message="Extrude below minimum temp")
    p = printer("failed", False, [row], name="Voron", family="klipper", _fault_model="Voron")
    ps.hide(None, one(p)["reported_code"], None, "james")
    assert one(p)["error"] is None and one(p)["error_hidden"]
    assert one({**p, "_alarms": [other]})["error"]                   # not every Klipper print error


def test_a_maintenance_reminder_is_due_not_an_error(kv, tasks):
    for p in (H2D, {**H2D, "_alarms": [alarm("0501040000030002", "x", "warning")]}):
        tasks.clear()
        p = one(p)
        assert p["error"] is None and p["state"] == "finish" and p["alerts"] == []
        assert p["mx_due"] == [{"code": "0501040000030002", "message": "Threaded rods need lubrication now.", "task_id": 1}]
        assert tasks == [("H2D", "0501040000030002", "Threaded rods need lubrication now.")]


def test_maintenance_wording_is_recognised():
    assert ps.is_maintenance("x", "Carbon rods need cleaning now.")
    assert ps.is_maintenance("x", "The nozzle wiper needs cleaning.")
    assert not ps.is_maintenance("x", "The factory data of AP board is abnormal; please replace the AP board")
    assert not ps.is_maintenance("x", "AMS A The power adapter voltage is too low")


def test_an_unknown_active_code_still_says_something(kv, tasks):
    p = one(printer(alarms=[alarm("0C00010000020098", "x", message="HMS 0C00_0098")]))
    assert p["error"] == "Unknown error (code 0C00-0100-0002-0098)" and "no description" in p["error_message"]
