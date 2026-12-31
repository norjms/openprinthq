"""A door that stands open while ABS prints is an alert, and the last finished print is told to those who want a sound."""
from datetime import timedelta

import pytest
from test_push_answer import farm  # noqa: F401


@pytest.fixture
def door(farm, monkeypatch):  # noqa: F811
    """The farm's first printer with an open door and ABS in its first slot; `at` moves the clock."""
    from app.services import print_watch
    f, real = farm, print_watch.now
    f.now.update(door_open=True, tray_now=0, ams=[{"id": 0, "tray": [{"id": 0, "tray_type": "ABS"}, {"id": 1, "tray_type": "PLA"}]}])
    f.at = lambda minutes: monkeypatch.setattr(print_watch, "now", lambda: real() + timedelta(minutes=minutes))
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import Alert
    with session_scope() as db:
        db.query(Alert).filter(Alert.ref == f"alert:door:{f.name}").delete()
    yield f
    with session_scope() as db:
        set_setting(db, "door_rule", None)


def states(f):
    from app.db import session_scope
    from app.models import Alert
    from app.services import print_watch
    with session_scope() as db:
        print_watch.look(db)
    with session_scope() as db:
        return [a.state for a in db.query(Alert).filter(Alert.ref == f"alert:door:{f.name}").order_by(Alert.id)]


def test_an_open_door_is_said_once_after_a_while_and_closed_with_the_door(door):
    assert states(door) == []
    door.at(4)
    assert states(door) == []
    door.at(6)
    assert states(door) == ["open"]
    door.at(9)
    assert states(door) == ["open"]
    door.now["door_open"] = False
    assert states(door) == ["resolved"]


@pytest.mark.parametrize("change", [{"tray_now": 1}, {"tray_now": 255}, {"door_open": None}, {"state": "IDLE"}])
def test_no_alert_for_pla_an_unknown_filament_no_sensor_or_no_print(door, change):
    door.now.update(change)
    states(door)
    door.at(30)
    assert states(door) == []


def test_the_minutes_and_the_filaments_are_settings(door):
    from app.db import session_scope
    from app.kv import set_setting
    from app.services.print_watch import clean_door_rule
    with session_scope() as db:
        set_setting(db, "door_rule", clean_door_rule(0, ["ABS"]))
    states(door)
    door.at(30)
    assert states(door) == []
    with session_scope() as db:
        set_setting(db, "door_rule", clean_door_rule(10, ["PLA", ""]))
    door.now["tray_now"] = 1
    states(door)
    door.at(45)
    assert states(door) == ["open"]
    with pytest.raises(ValueError):
        clean_door_rule(-1, [])


def test_the_last_finished_print_is_only_for_who_wants_the_sound():
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import PlateCheck, User
    from app.routers.ops import _last_done
    from app.services import farm
    with session_scope() as db:
        u = User(sub="sound-wanted", username="sound-wanted", prefs={})
        db.add(u)
        db.flush()
        me = {"user_id": u.id}
        assert _last_done(db, me) is None and _last_done(db, {}) is None
        u.prefs = {"done_sound": True}
        db.flush()
        set_setting(db, "farm_last_done", None)
        assert _last_done(db, me) == 0
        farm.print_over(db, "SoundPrinter", "print-sound", "cube", None, "failed")
        assert _last_done(db, me) == 0           # only one that finished
        farm.print_over(db, "SoundPrinter", "print-sound-2", "cube", None, "completed")
        assert _last_done(db, me) > 1700000000
        db.query(PlateCheck).filter_by(printer_name="SoundPrinter").delete()
        db.delete(u)
