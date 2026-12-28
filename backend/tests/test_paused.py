"""A paused print: why, the steps its printer offers, and what each sends (services/paused.py)."""
import json

import httpx
import pytest

from test_openprinthq_alarms_controls import AlarmFake, _client
from test_openprinthq_driver import API

FEED = {"code": "0x8028", "attr": 117604392, "module": 7, "severity": 2, "full_code": "07028028", "job_id": "814",
        "actions": ["CONTINUE", "CHECK_ASSISTANT"], "description": "Failed to feed filament to the extruder. Please check the assistant for details."}
CAMERA = {"code": "0x20014", "attr": 201326848, "module": 12, "severity": 2, "full_code": "0C00010000020014", "job_id": "814",
          "actions": [], "description": "Nozzle Camera is malfunctioning."}


class PausedFake(AlarmFake):
    def __init__(self, errors=(FEED, CAMERA)):
        super().__init__()
        self.name = self.printers[0]["name"]
        self.pid = self.printers[0]["id"]
        self.status[self.pid] = {"connected": True, "state": "PAUSE", "hms_errors": list(errors)}
        self.alarm_rows = []

    def handler(self, request):
        if request.url.path == f"{API}/printers/{self.pid}/hms/execute-action":
            self.calls.append(("POST", "execute-action", request.content.decode(), {}))
            return httpx.Response(200, json={"success": True})
        return super().handler(request)

    def sent(self, what):
        return [json.loads(c[2]) if c[2] else None for c in self.calls if what in c[1] and c[0] == "POST"]


def test_the_step_is_the_printers_own_for_the_error():
    from app.services import paused
    f = PausedFake()
    c = _client(f)
    assert paused.steps(c.status_of(f.name)) == [{"action": "CONTINUE", "error": "07028028", "label": "Try again and go on"}]
    assert paused.go_on(c, f.name, "CONTINUE", "07028028") == "Try again and go on"
    assert f.sent("execute-action") == [{"print_error": "07028028", "action": "CONTINUE", "job_id": "814"}]
    assert not f.sent("print/resume")


def test_a_pause_without_such_an_error_is_resumed_the_plain_way():
    from app.services import paused
    f = PausedFake(errors=[CAMERA])
    c = _client(f)
    assert paused.go_on(c, f.name) == "Resume"
    assert len(f.sent("print/resume")) == 1 and not f.sent("execute-action")


def test_nothing_is_sent_when_it_went_on_or_the_error_changed():
    from app.services import paused
    f = PausedFake()
    c = _client(f)
    with pytest.raises(ValueError, match="has changed"):
        paused.go_on(c, f.name, "IGNORE_RESUME", "05008051")
    f.status[f.pid]["state"] = "RUNNING"
    with pytest.raises(ValueError, match="isn't paused"):
        paused.go_on(c, f.name)
    assert not f.sent("print/resume") and not f.sent("execute-action")


def test_every_button_that_goes_on_has_a_label_and_none_stops_the_print():
    from app.services.paused import STEPS
    assert not {"STOP_PRINTING", "ABORT", "CHECK_ASSISTANT", "OK_BUTTON", "CANCLE"} & set(STEPS)


def test_it_keeps_saying_why_after_the_alert_was_cleared(env):
    from app.db import session_scope
    from app.services import paused
    f = PausedFake(errors=[])
    from datetime import datetime, timezone
    t = datetime.now(timezone.utc).isoformat()
    f.alarm_rows = [{"id": 9, "printer_id": f.pid, "printer_name": f.name, "source": "bambu", "code": "0702_8028", "full_code": "07028028", "severity": "serious",
                     "message": FEED["description"], "active": False, "first_seen": t, "last_seen": t, "cleared_at": t, "dismissed_at": t},
                    {"id": 8, "printer_id": f.pid, "printer_name": f.name, "source": "bambu", "code": "0700_8010", "severity": "serious", "message": "It went away by itself, a while ago",
                     "active": False, "first_seen": t, "last_seen": t, "cleared_at": t, "dismissed_at": None}]
    with session_scope() as db:
        d = paused.look(db, _client(f), f.name)
        assert d["paused"] and d["steps"] == [paused.PLAIN]
        assert [(w["title"], w["cleared"]) for w in d["why"]] == [("Failed to feed filament to the extruder", True)]
        f.status[f.pid]["hms_errors"] = [CAMERA, FEED]
        assert [w["title"] for w in paused.look(db, _client(f), f.name)["why"]][0] == "Failed to feed filament to the extruder"


def test_an_alert_that_stops_nothing_is_not_why(env):
    from app.db import session_scope
    from app.services import paused
    f = PausedFake(errors=[CAMERA])
    from datetime import datetime, timezone
    t = datetime.now(timezone.utc).isoformat()
    row = {"id": 9, "printer_id": f.pid, "printer_name": f.name, "source": "bambu", "code": "0C00_0014", "full_code": CAMERA["full_code"], "severity": "serious",
           "message": CAMERA["description"], "active": True, "first_seen": t, "last_seen": t, "cleared_at": None, "dismissed_at": t, "dismissed_by": "Cleared by itself",
           "clears_itself": True, "auto_clear_code": CAMERA["full_code"]}
    f.alarm_rows = [row]
    with session_scope() as db:
        assert paused.look(db, _client(f), f.name)["why"] == []                    # somebody pressed Pause
        f.status[f.pid]["hms_errors"] = [CAMERA, FEED]
        assert [w["title"] for w in paused.look(db, _client(f), f.name)["why"]] == ["Failed to feed filament to the extruder"]
        f.status[f.pid]["hms_errors"] = [CAMERA]
        row.update(dismissed_at=None, dismissed_by=None)                           # the farm shows it: nothing else says why
        assert [w["title"] for w in paused.look(db, _client(f), f.name)["why"]] == ["Nozzle Camera is malfunctioning"]
