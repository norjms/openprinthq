"""Printers shared by the team, narrowed per person by the owner (B32): the hub keeps who may use which printer,
applies it wherever it shows or acts on a printer, and hands it to the farm. The farm is a fake with three
printers."""
import secrets
from types import SimpleNamespace

import pytest

from app.clients.base import ApiError
from tests.test_teams import as_user, client, key_for, people, real_auth  # noqa: F401  (fixtures)

PRINTERS = [{"id": 1, "name": "Alpha", "online": True, "busy": False, "state": "idle"},
            {"id": 2, "name": "Beta", "online": True, "busy": False, "state": "idle"},
            {"id": 3, "name": "Gamma", "online": False, "busy": False, "state": "offline"}]


class FakeFarm:
    kind = "openprinthq"

    def __init__(self):
        self.commands, self.pushed, self.push_status, self.takes_rights = [], [], None, True

    def printers(self):
        return {"printers": [dict(x) for x in PRINTERS]}

    def printer(self, name):
        return dict(next(x for x in PRINTERS if x["name"].lower() == name.lower()))

    def camera_states(self):
        return [{"id": 1, "name": "Alpha", "camera": "on"}, {"id": 2, "name": "Beta", "camera": "none"},
                {"id": 3, "name": "Gamma", "camera": None}]

    def nozzles(self, pid):
        return []

    filament_paths = loaded = nozzles

    def command(self, name, command, args=None, confirm=False):
        self.commands.append((name, command))
        return {"ok": True}

    def alarms(self, state="active", printer=None, unacknowledged=False):
        return [{"id": 10, "printer_id": 1, "code": "A"}, {"id": 11, "printer_id": 2, "code": "B"}]

    def alarm_summary(self):
        return {"active": 2, "printers": [1, 2], "printer_names": ["Alpha", "Beta"]}

    def alarm(self, alarm_id):
        return next(dict(a) for a in self.alarms() if a["id"] == alarm_id)

    def dismiss_alarm(self, alarm_id, by=None):
        self.commands.append(("dismiss", alarm_id))
        return {"dismissed": 1}

    def suppress_alarm(self, alarm_id, by=None):
        self.commands.append(("suppress", alarm_id))
        return {"id": 5, "printer_id": self.alarm(alarm_id)["printer_id"]}

    def alarm_suppressions(self, printer=None):
        return [{"id": 5, "printer_id": 1, "code": "A"}, {"id": 6, "printer_id": 2, "code": "B"}]

    def unsuppress_alarm(self, sid):
        self.commands.append(("unsuppress", sid))
        return {"removed": 1}

    def push_printer_access(self, body):
        if self.push_status:
            raise ApiError("openprinthq", self.push_status, "nope")
        self.pushed.append(body)
        return SimpleNamespace(json=lambda: {"rights": self.takes_rights})


@pytest.fixture
def farm(monkeypatch):
    from app import clients
    from app.routers import mobile
    from app.services import printer_access
    f = FakeFarm()
    monkeypatch.setattr(clients, "farm", lambda: f)
    monkeypatch.setattr(clients, "farm_kind", lambda team_id=None: "openprinthq")
    monkeypatch.setattr(mobile, "_farm", lambda: f)
    printer_access._cache.update(at=0.0, printers=[])
    yield f
    printer_access._cache.update(at=0.0, printers=[])


def _names(c):
    r = c.get("/api/mobile/v1/printers")
    assert r.status_code == 200, r.text
    return [x["name"] for x in r.json()["printers"]]


def test_people_from_before_keep_every_printer_until_the_owner_narrows_it(farm, people, real_auth):
    assert _names(as_user(people["member"])) == ["Alpha", "Beta", "Gamma"]
    team = as_user(people["owner"]).get("/api/team").json()
    mine = {m["user_id"]: m["printers"] for m in team["members"]}
    assert mine[people["member"]] == "all" and mine[people["owner"]] == "all"


def test_the_owner_chooses_printers_and_the_rest_disappear(farm, people, real_auth):
    boss, mo = as_user(people["owner"]), as_user(people["member"])
    assert boss.get("/api/team/printers").json()["printers"] == [
        {"id": "1", "name": "Alpha"}, {"id": "2", "name": "Beta"}, {"id": "3", "name": "Gamma"}]
    r = boss.put(f"/api/team/members/{people['member']}/printers", json={"printers": ["2"]})
    assert r.status_code == 200, r.text
    assert r.json()["printers"] == ["2"]
    assert _names(mo) == ["Beta"]
    assert _names(boss) == ["Alpha", "Beta", "Gamma"]          # owners always have all
    assert mo.get("/api/mobile/v1/printers/Alpha").status_code == 404
    assert mo.get("/api/mobile/v1/printers/beta").status_code == 200   # names match as the farm's do
    assert mo.post("/api/mobile/v1/printers/Alpha/command", json={"command": "pause"}).status_code == 404
    assert mo.post("/api/mobile/v1/printers/Beta/command", json={"command": "pause"}).status_code == 200
    assert farm.commands == [("Beta", "pause")]
    assert boss.get("/api/farm/cameras").json()["cameras"] == {"Alpha": "on", "Beta": "none", "Gamma": None}
    assert mo.get("/api/farm/cameras").json()["cameras"] == {"Beta": "none"}
    assert [x["name"] for x in mo.get("/api/farm").json()["printers"]] == ["Beta"]
    assert [a["id"] for a in mo.get("/api/farm/alarms").json()["alarms"]] == [11]
    s = mo.get("/api/farm/alarms/summary").json()
    assert s["printers"] == [2] and s["printer_names"] == ["Beta"]
    assert mo.get("/api/farm/alarms", params={"printer": "Alpha"}).status_code == 404
    # Acting on an alarm or a suppression: only on her own printers.
    m = "/api/mobile/v1"
    assert mo.post(f"{m}/alarms/10/dismiss").status_code == 404
    assert mo.post(f"{m}/alarms/10/suppress").status_code == 404
    assert mo.post(f"{m}/alarms/10/ack").status_code == 404
    assert mo.post(f"{m}/alarms/11/dismiss").status_code == 200
    r = mo.post(f"{m}/alarms/11/suppress")
    assert r.status_code == 200 and r.json()["suppression"]["printer_id"] == 2
    assert [x["id"] for x in mo.get(f"{m}/alarm-suppressions").json()["suppressions"]] == [6]
    assert mo.delete(f"{m}/alarm-suppressions/5").status_code == 404
    assert mo.delete(f"{m}/alarm-suppressions/6").status_code == 200
    assert farm.commands[-3:] == [("dismiss", 11), ("suppress", 11), ("unsuppress", 6)]
    # back to all
    boss.put(f"/api/team/members/{people['member']}/printers", json={"printers": "all"})
    assert _names(mo) == ["Alpha", "Beta", "Gamma"]


def test_an_empty_list_means_no_printers(farm, people, real_auth):
    as_user(people["owner"]).put(f"/api/team/members/{people['member']}/printers", json={"printers": []})
    assert _names(as_user(people["member"])) == []


def _join(people, role="member", perms=None):
    """Someone invited by the owner who accepts: the way in for everyone who is not the hub's first owner."""
    from app.db import session_scope
    from app.models import User
    from app.services import teams as ts
    from app.tenant import unscoped
    tag = secrets.token_hex(3)
    with session_scope() as db, unscoped():
        u = User(sub=f"new-{tag}", email=f"new-{tag}@shop.example", name="New Person")
        db.add(u)
        db.flush()
        _, inv = ts.create_invite(db, 1, u.email, role, db.get(User, people["owner"]), perms=perms)
        ts.accept_invite(db, inv, u)
        return u.id, u.email.lower()


def test_someone_new_has_no_printers_until_the_owner_picks_them(farm, people, real_auth):
    from app.auth import NO_PRINTERS
    from app.db import session_scope
    from app.services import printer_access
    from app.tenant import use_team
    uid, email = _join(people)
    boss, new = as_user(people["owner"]), as_user(uid)
    row = next(m for m in boss.get("/api/team").json()["members"] if m["user_id"] == uid)
    assert row["printers"] == [] and "farm_control" in row["perms"]      # what they were given waits for a printer
    me = new.get("/api/me").json()
    assert me["no_printers"] is True and not {"farm", "farm_queue", "farm_control"} & set(me["perms"])
    assert new.get("/api/mobile/v1/me").json()["no_printers"] is True
    assert _names(new) == [] and new.get("/api/farm").json()["printers"] == []
    assert new.get("/api/farm/cameras").json() == {"cameras": {}}
    for path, body in (("/api/farm/printers/Alpha/command", {"command": "pause"}), ("/api/mobile/v1/queue/1/cancel", {}),
                       ("/api/farm/jobs/1/priority", {"priority": 50}), ("/api/plate-checks/1/pass", {})):
        r = new.post(path, json=body)
        assert r.status_code == 403 and r.json()["detail"] == NO_PRINTERS, path
    key = key_for(1, uid, ("read", "write"))
    r = client().post("/api/mobile/v1/printers/Alpha/command", json={"command": "pause"}, headers={"Authorization": f"Bearer {key}"})
    assert r.status_code == 403 and r.json()["detail"] == NO_PRINTERS
    with session_scope() as db, use_team(1):
        body = printer_access.payload(db, 1)
        assert body["people"][email] == [] and body["rights"][email] == ["watch", "inventory"]
    assert farm.commands == []
    # One printer, and what they were given works, on that one.
    assert boss.put(f"/api/team/members/{uid}/printers", json={"printers": ["2"]}).json()["printers"] == ["2"]
    assert new.get("/api/me").json()["no_printers"] is False and _names(new) == ["Beta"]
    assert new.post("/api/farm/printers/Beta/command", json={"command": "pause"}).status_code == 200
    assert new.post("/api/farm/printers/Alpha/command", json={"command": "pause"}).status_code == 404


def test_an_owner_has_every_printer_from_the_first_minute(farm, people, real_auth):
    uid, email = _join(people, role="owner")
    assert _names(as_user(uid)) == ["Alpha", "Beta", "Gamma"]
    boss, (mid, _) = as_user(people["owner"]), _join(people)
    assert _names(as_user(mid)) == []
    assert boss.patch(f"/api/team/members/{mid}", json={"role": "owner"}).json()["printers"] == "all"
    assert _names(as_user(mid)) == ["Alpha", "Beta", "Gamma"]


def test_an_invite_to_someone_already_here_leaves_their_printers(farm, people, real_auth):
    from app.db import session_scope
    from app.models import User
    from app.services import teams as ts
    from app.tenant import unscoped
    with session_scope() as db, unscoped():
        u = db.get(User, people["viewer"])
        _, inv = ts.create_invite(db, 1, "someone@shop.example", "member", None)
        inv.email = u.email
        ts.accept_invite(db, inv, u)
    assert _names(as_user(people["viewer"])) == ["Alpha", "Beta", "Gamma"]


def test_what_belongs_to_another_printer_is_out_of_reach_by_its_number(farm, people, real_auth):
    """A job, a plate check and a maintenance task do not name their printer in the address."""
    from app.db import session_scope
    from app.models import FarmJob, MaintTask, PlateCheck, PrinterProfile
    from app.tenant import use_team
    tag = secrets.token_hex(3)
    with session_scope() as db, use_team(1):
        rows = {}
        for n in ("Alpha", "Beta"):
            j = FarmJob(external_id=f"{tag}{n}", name=f"{tag} {n}", status="printing", printer_name=n)
            c = PlateCheck(printer_name=n, external_job_id=f"{tag}{n}", job_name=f"{tag} {n}", state="waiting")
            t = MaintTask(printer_name=n, title=f"{tag} {n}", state="open")
            db.add_all([j, c, t])
            db.flush()
            rows[n] = (j.external_id, c.id, t.id)
    with session_scope() as db, use_team(1):
        prof = PrinterProfile(name=f"{tag} Alpha", farm_printer="Alpha", machine_preset="any")
        db.add(prof)
        db.flush()
        profile = prof.id
    boss, mo = as_user(people["owner"]), as_user(people["member"])
    boss.put(f"/api/team/members/{people['member']}/printers", json={"printers": ["2"]})
    job, check, task = rows["Alpha"]
    for method, path, body in (("post", f"/api/farm/jobs/{job}/cancel", None), ("post", f"/api/mobile/v1/queue/{job}/cancel", {}),
                               ("post", f"/api/farm/jobs/{job}/priority", {"priority": 50}), ("post", f"/api/mobile/v1/queue/{job}/priority", {"priority": 50}),
                               ("post", f"/api/plate-checks/{check}/pass", {}), ("post", f"/api/mobile/v1/plate-checks/{check}/fail", {"reason": "other"}),
                               ("post", f"/api/plate-checks/{check}/skip", None), ("post", f"/api/maintenance/tasks/{task}/done", {}),
                               ("post", f"/api/maintenance/tasks/{task}/dismiss", None), ("post", f"/api/maintenance/tasks/{task}/service", {"out_of_service": True}),
                               ("put", f"/api/printer-profiles/{profile}/plate", {"plate_id": None}), ("get", f"/api/farm/jobs/{job}/why", None),
                               ("post", "/api/farm/alarms/10/ack", None), ("post", "/api/maintenance/tasks", {"printer": "Alpha", "title": "x"})):
        r = getattr(mo, method)(path, **({} if method == "get" else {"json": body}))
        assert r.status_code == 404, (path, r.status_code, r.text)
    assert mo.post("/api/farm/hidden-errors", json={"code": "0300"}).status_code == 403          # for every printer
    mine = lambda rows, k: [x[k] for x in rows if x[k].startswith(tag)]  # noqa: E731
    seen = mo.get("/api/farm").json()
    assert mine(seen["queue"], "name") == mine(seen["checks"], "job_name") == [f"{tag} Beta"]
    assert mine(mo.get("/api/mobile/v1/queue").json()["jobs"], "name") == [f"{tag} Beta"]
    assert mine(mo.get("/api/mobile/v1/plate-checks").json()["waiting"], "job_name") == [f"{tag} Beta"]
    assert mine(mo.get("/api/maintenance").json()["open"], "title") == [f"{tag} Beta"]
    assert mo.post(f"/api/maintenance/tasks/{rows['Beta'][2]}/dismiss").status_code == 200
    assert sorted(mine(boss.get("/api/farm").json()["queue"], "name")) == [f"{tag} Alpha", f"{tag} Beta"]
    boss.put(f"/api/team/members/{people['member']}/printers", json={"printers": "all"})
    assert mo.post(f"/api/plate-checks/{check}/skip").status_code == 200


def test_only_an_owner_chooses_and_owners_cannot_be_narrowed(farm, people, real_auth):
    mo = as_user(people["member"])
    assert mo.put(f"/api/team/members/{people['viewer']}/printers", json={"printers": ["1"]}).status_code == 403
    boss = as_user(people["owner"])
    assert boss.put(f"/api/team/members/{people['owner']}/printers", json={"printers": ["1"]}).status_code == 400
    assert boss.put(f"/api/team/members/{people['member']}/printers", json={"printers": 5}).status_code in (400, 422)


def test_the_farm_is_told_who_may_use_which_printer(farm, people, real_auth):
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import User
    from app.services import printer_access
    from app.tenant import use_team
    as_user(people["owner"]).put(f"/api/team/members/{people['member']}/printers", json={"printers": ["2", "3"]})
    with session_scope() as db, use_team(1):
        set_setting(db, printer_access.LAST_PUSH, None)
        db.commit()
        out = printer_access.push(db, 1)
        assert out["pushed"] >= 3
        body = farm.pushed[-1]
        mo = db.get(User, people["member"]).email.lower()
        boss = db.get(User, people["owner"]).email.lower()
        assert body["version"] == 1
        assert body["people"][mo] == [2, 3]
        assert body["people"][boss] == "all" and boss in body["owners"]
        assert printer_access.push(db, 1) == {"unchanged": True}
        set_setting(db, printer_access.LAST_PUSH, None)
        farm.push_status = 404                 # an older farm: noted, not an error
        assert printer_access.push(db, 1) == {"skipped": "older farm"}
        farm.push_status = 500
        with pytest.raises(ApiError):
            printer_access.push(db, 1)


def test_a_change_queues_the_push(farm, people, real_auth):
    from sqlalchemy import select

    from app.db import session_scope
    from app.models import Job
    from app.tenant import unscoped
    as_user(people["owner"]).put(f"/api/team/members/{people['member']}/printers", json={"printers": ["1"]})
    with session_scope() as db, unscoped():
        assert db.execute(select(Job).where(Job.kind == "farm.push_printer_access", Job.state == "queued")).first()


def test_nothing_is_pushed_before_a_farm_is_chosen(farm, people, monkeypatch):
    from app import clients
    from app.db import session_scope
    from app.services import printer_access
    from app.services.installation import FarmNotChosen
    from app.tenant import use_team

    def none(team_id=None):
        raise FarmNotChosen()
    monkeypatch.setattr(clients, "farm_kind", none)
    with session_scope() as db, use_team(1):
        assert printer_access.push(db, 1) == {"skipped": "no farm chosen"}
