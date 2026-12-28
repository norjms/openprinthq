"""A print stopped by a power cut (services/power_loss.py): the alert that stays, and each way to go on."""
import secrets
from datetime import timedelta

import pytest

from tests.test_push_fixes import Farm, _client, _key, _paths, setup  # noqa: F401


@pytest.fixture
def cut(setup):  # noqa: F811
    """A printer that prints a job and then goes offline: its name, the farm, and the job's number there."""
    from app.db import session_scope
    from app.models import Alert, FarmJob
    from app.services import farm
    made = []

    def go(state="idle", progress=62.0):
        name, ext = f"PL-{secrets.token_hex(3)}", str(secrets.randbelow(10**9) + 10**9)
        f = setup(Farm(name, "printing"))
        f.submit_job = lambda **kw: f.calls.append(("submit", kw["file_ref"])) or {"job_ids": [int(ext) + 1]}
        f.run_gcode = lambda n, line: f.calls.append(("gcode", n, line)) or {}
        with session_scope() as db:
            db.add(FarmJob(external_id=ext, name="Vase", status="printing", printer_name=name, file_ref="44", progress=progress))
        made.append(ext)
        with session_scope() as db:
            farm.ingest_event(db, "printer.offline", {"printer_name": name})
            a = db.query(Alert).filter(Alert.ref == f"alert:printer_offline:{name}").one()
            assert a.subject["job"] == ext and a.title == f"{name} went offline"
            aid = a.id
        f.p = {**Farm(name, state).p}
        return name, f, ext, aid
    yield go
    with session_scope() as db:
        db.query(FarmJob).filter(FarmJob.external_id.in_(made)).delete()
        db.query(Alert).filter(Alert.ref.like("alert:printer_offline:PL-%")).delete()


def _look(settled=True):
    """The check that runs every 2 minutes, twice: a printer that is just back is given a moment."""
    from app.db import session_scope
    from app.services import farm, power_loss
    out = []
    for _ in range(2 if settled else 1):
        with session_scope() as db:
            out += farm.offline_resolve(db)
        power_loss.SETTLE = timedelta(0)
    power_loss.SETTLE = timedelta(seconds=90)
    return out


def _get(aid):
    from app.db import session_scope
    from app.models import Alert
    with session_scope() as db:
        a = db.get(Alert, aid)
        return a.state, a.title, a.count


def test_a_print_that_goes_on_closes_its_alert(cut):
    name, f, _, aid = cut("printing")
    assert _look() == [name] and _get(aid)[0] == "resolved"


def test_a_print_that_stopped_is_named_once_and_can_be_printed_again(cut):
    name, f, ext, aid = cut("idle")
    assert _look(settled=False) == [] and _get(aid) == ("open", f"{name} went offline", 1)
    assert _look() == [] and _get(aid) == ("open", f"{name} is back, but its print didn't go on", 2)
    _look()
    assert _get(aid)[2] == 2                                              # told once
    h, c = _key(), _client()
    a, paths = _paths(c, h, aid)
    assert list(paths) == ["again", "leave"] and paths["again"]["off"] is None
    assert ["Print", "Vase"] in a["context"]["summary"] and ["How far it was", "62%"] in a["context"]["summary"]
    assert f.calls == []
    r = c.post(f"/api/alerts/{aid}/do/again", headers=h, json={}).json()
    assert r["closed"] and f.calls == [("submit", "44")]


def test_a_paused_print_goes_on_the_printers_own_way(cut):
    name, f, _, aid = cut("pause")
    f.errors = [{"full_code": "03008001", "actions": ["RESUME_PRINTING", "STOP_PRINTING"]}]
    _look()
    h, c = _key(), _client()
    _, paths = _paths(c, h, aid)
    assert list(paths) == ["resume", "again", "stop", "leave"] and paths["resume"]["confirm"] and paths["again"]["off"]
    assert c.post(f"/api/alerts/{aid}/do/again", headers=h, json={}).status_code == 400
    assert c.post(f"/api/alerts/{aid}/do/resume", headers=h, json={}).json()["closed"]
    assert f.calls == [("step", name, "03008001", "RESUME_PRINTING")]


@pytest.mark.parametrize("macro,offered", [("RESUME_INTERRUPTED", True), ("G28\nM112", False), (None, False)])
def test_klipper_goes_on_with_the_macro_its_own_config_has(cut, macro, offered):
    name, f, _, aid = cut("idle")
    f.status_of = lambda n: {"connected": True, "state": f.p["state"], "klipper_controls": {"power_loss_resume": macro}}
    _look()
    h, c = _key(), _client()
    _, paths = _paths(c, h, aid)
    assert ("macro" in paths) is offered
    r = c.post(f"/api/alerts/{aid}/do/macro", headers=h, json={})
    assert (r.status_code == 200) is offered and f.calls == ([("gcode", name, macro)] if offered else [])


def test_a_macro_never_runs_on_a_printer_that_prints_again(cut):
    name, f, _, aid = cut("idle")
    f.status_of = lambda n: {"klipper_controls": {"power_loss_resume": "RESUME_INTERRUPTED"}}
    _look()
    f.p = Farm(name, "printing").p
    r = _client().post(f"/api/alerts/{aid}/do/macro", headers=_key(), json={})
    assert r.status_code == 400 and f.calls == []


def test_the_hub_was_off_too(setup):  # noqa: F811
    from app.db import session_scope
    from app.kv import set_setting, setting
    from app.models import Alert, FarmJob
    from app.services import power_loss
    tag = secrets.token_hex(3)
    ids = {n: str(secrets.randbelow(10**9) + 10**9) for n in ("goes-on", "stopped", "away", "done")}
    names = {n: f"PL-{tag}-{n}" for n in ids}
    f = setup(Farm("x"))
    ps = [Farm(names[n], s, on).p for n, s, on in (("goes-on", "printing", True), ("stopped", "idle", True),
                                                   ("away", "idle", False), ("done", "idle", True))]
    f.printers = lambda: {"printers": ps}
    with session_scope() as db:
        before = setting(db, power_loss.NOTE)
        for n, ext in ids.items():
            db.add(FarmJob(external_id=ext, name=n, status="completed" if n == "done" else "printing", printer_name=names[n]))

    def run(minutes):
        with session_scope() as db:
            at = power_loss.datetime.now(power_loss.datetime.now().astimezone().tzinfo) - timedelta(minutes=minutes)
            set_setting(db, power_loss.NOTE, {"at": at.isoformat(), "jobs": [{"printer": names[n], "job": ids[n]} for n in ids]})
        with session_scope() as db:
            found = power_loss.hub_was_off(db, ps)
            return found, [j["job"] for j in setting(db, power_loss.NOTE)["jobs"]]
    try:
        assert run(3) == ([], [ids["goes-on"]])                           # the hub was running: nothing to say
        assert run(30) == ([names["stopped"], names["away"]], [ids["goes-on"]])
        with session_scope() as db:
            said = {a.subject["printer"]: a.title for a in db.query(Alert).filter(Alert.ref.like(f"alert:printer_offline:PL-{tag}%"))}
        assert said == {names["stopped"]: f"{names['stopped']} is back, but its print didn't go on",
                        names["away"]: f"{names['away']} is offline since the hub was off"}
    finally:
        with session_scope() as db:
            set_setting(db, power_loss.NOTE, before)
            db.query(FarmJob).filter(FarmJob.external_id.in_(ids.values())).delete()
            db.query(Alert).filter(Alert.ref.like(f"alert:printer_offline:PL-{tag}%")).delete()
