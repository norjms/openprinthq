"""What each person may do on the print farm: watching comes with view, farm_queue sends work, farm_control runs the
printers. Before Dec 2026 one permission, "farm", covered the last two; people, invites and keys that have it keep
both. The farm is the fake of test_printer_access."""
import json
import re

import pytest

from app.models import LEGACY_PERMS, PERMS, ROLE_PERMS
from tests.test_mobile_api import H, _key
from tests.test_orcaslicer_access import GROUP, _events, orca  # noqa: F401  (fixture)
from tests.test_printer_access import farm  # noqa: F401  (fixture)
from tests.test_teams import as_user, client, people, real_auth  # noqa: F401  (fixtures)

QUEUE = {"/api/orders/{order_id}/send", "/api/farm/jobs/tags", 
    "/api/mobile/v1/library/files/{fid}/print", "/api/mobile/v1/prints/{aid}/print",
    "/api/farm/sync", "/api/farm/jobs/{job_id}/priority", "/api/farm/jobs/{job_id}/cancel", "/api/orders/{order_id}/due",
    "/api/orders/{order_id}/prioritise", "/api/orders/{order_id}/problem", "/api/orders/{order_id}/steps/{step_id}", "/api/models/{model_id}/print", "/api/quotes/{qid}/approve", "/api/quotes/{qid}/refuse",
    "/api/farm/jobs/{job_id}/move", "/api/farm/jobs/{job_id}/filament", "/api/farm/jobs/{job_id}/match-level",
    "/api/mobile/v1/queue/{job_id}/priority", "/api/mobile/v1/queue/{job_id}/cancel", "/api/mobile/v1/orders/{order_id}/prioritise", "/api/mobile/v1/orders/{order_id}/problem", "/api/mobile/v1/orders/{order_id}/steps/{step_id}",
    "/api/mobile/v1/quotes/{qid}/approve", "/api/mobile/v1/quotes/{qid}/refuse", "/api/mobile/v1/products/{product_id}/print",
    "/api/mobile/v1/farm/jobs/{job_id}/move", "/api/mobile/v1/farm/jobs/{job_id}/filament", "/api/mobile/v1/farm/jobs/{job_id}/match-level",
    "/api/farm/files", "/api/mobile/v1/library/files", "/api/mobile/v1/library/from-site", "/api/mobile/v1/library/files/{fid}/queue",
    "/api/mobile/v1/queue/order", "/api/mobile/v1/queue/{job_id}/next", "/api/mobile/v1/queue/{job_id}/printer",
    "/api/mobile/v1/queue/{job_id}/release",
    "/api/mobile/v1/projects/{pid}/queue", "/api/mobile/v1/projects/{pid}/parts/{item}", "/api/mobile/v1/library/collections",
    "/api/mobile/v1/library/collections/{cid}", "/api/mobile/v1/library/collections/{cid}/files",
    "/api/mobile/v1/desktop/files", "/api/mobile/v1/desktop/jobs",
}


def give(user_id, perms=None, role="viewer"):
    from app.db import session_scope
    from app.services.teams import membership
    from app.tenant import unscoped
    with session_scope() as db, unscoped():
        m = membership(db, 1, user_id)
        m.role, m.perms = role, perms


def routes():
    """Every route a farm permission guards: (method, path, permission)."""
    from app.main import app
    for r in app.routes:
        for d in getattr(getattr(r, "dependant", None), "dependencies", []):
            if getattr(d.call, "__qualname__", "") == "need.<locals>.dep":
                perm = dict(zip(d.call.__code__.co_freevars, (c.cell_contents for c in d.call.__closure__)))["perm"]
                if perm.startswith("farm"):
                    yield sorted(r.methods)[0], r.path, perm


def test_every_route_of_the_farm_asks_for_queue_or_control():
    found = list(routes())
    assert len(found) > 60 and {p for *_, p in found} == {"farm_queue", "farm_control"}
    assert {path for _, path, p in found if p == "farm_queue"} == QUEUE


def test_a_viewer_and_someone_who_only_sends_work_are_refused(farm, people, real_auth):
    val, mo = as_user(people["viewer"]), as_user(people["member"])
    give(people["member"], ["view", "farm_queue"])
    for method, path, perm in routes():
        url = re.sub(r"\{\w+\}", "1", path)
        assert val.request(method, url).status_code == 403, (method, path)
        if perm == "farm_control":
            assert mo.request(method, url).status_code == 403, (method, path)
    assert farm.commands == []
    assert val.get("/api/farm").status_code == 200 and val.get("/api/mobile/v1/printers").status_code == 200
    assert val.get("/api/plugin/farm").json()["can_act"] is False
    r = mo.post("/api/farm/printers/Alpha/command", json={"command": "pause"})
    assert r.status_code == 403 and "control the printers" in r.json()["detail"]
    give(people["member"], ["view", "farm_control"])
    assert mo.post("/api/farm/printers/Alpha/command", json={"command": "pause"}).status_code == 200
    assert mo.post("/api/farm/jobs/1/priority", json={"priority": 50}).status_code == 403


def test_canceling_a_waiting_job_is_the_queue_and_stopping_a_print_is_control(farm, people, real_auth, monkeypatch):
    from app.db import session_scope
    from app.models import FarmJob
    from app.routers import farm as farm_routes
    from app.tenant import use_team
    done = []
    farm.cancel_job = lambda i: done.append(("stop", i))
    farm.cancel_queued = lambda i, why: done.append(("cancel", i))
    monkeypatch.setattr(farm_routes.farm, "_client", lambda: farm)
    with session_scope() as db, use_team(1):
        db.add(FarmJob(external_id="98001", name="waits", status="queued"))
        db.add(FarmJob(external_id="98002", name="prints", status="printing"))
    give(people["member"], ["view", "farm_queue"])
    mo = as_user(people["member"])
    for path, body in (("/api/farm/jobs/{}/cancel", None), ("/api/mobile/v1/queue/{}/cancel", {})):
        assert mo.post(path.format("98001"), json=body).status_code == 200
        r = mo.post(path.format("98002"), json=body)
        assert r.status_code == 403 and "printing already" in r.json()["detail"]
    assert done == [("cancel", "98001")] * 2
    give(people["member"], None, "member")
    assert mo.post("/api/farm/jobs/98002/cancel").status_code == 200 and done[-1] == ("stop", 98002)


def test_what_had_the_farm_permission_keeps_both_parts(farm, people, real_auth):
    assert "farm" not in PERMS and LEGACY_PERMS == {"farm": ("farm_queue", "farm_control")}
    assert all({"farm_queue", "farm_control"} <= set(ROLE_PERMS[r]) for r in ("member", "admin", "owner")) and ROLE_PERMS["viewer"] == ["view"]
    # A person's own list from before, exactly as the row says it.
    give(people["viewer"], ["view", "slice", "farm"])
    val = as_user(people["viewer"])
    me = val.get("/api/me").json()
    assert set(me["perms"]) == {"view", "slice", "farm_queue", "farm_control", "farm"}, "farm stays for apps from before"
    assert val.post("/api/farm/printers/Alpha/command", json={"command": "pause"}).status_code == 200
    # A key: whole, and never more than its person.
    key = _key(["farm"], user_id=people["viewer"])
    c = client()
    assert set(c.get("/api/mobile/v1/me", headers=H(key)).json()["perms"]) == {"view", "farm_queue", "farm_control", "farm"}
    give(people["viewer"], ["view", "farm_queue"])
    assert c.get("/api/mobile/v1/me", headers=H(key)).json()["perms"] == ["view", "farm_queue"]
    assert "farm" not in val.get("/api/me").json()["perms"]
    # An owner saving with an app from before says "farm"; what is kept has today's names.
    boss = as_user(people["owner"])
    r = boss.patch(f"/api/team/members/{people['viewer']}", json={"perms": ["view", "farm"]})
    assert r.status_code == 200 and r.json()["perms"] == ["view", "farm_queue", "farm_control"]
    # The role's own set written out is not a custom one.
    r = boss.patch(f"/api/team/members/{people['member']}", json={"perms": ["view", "models", "slice", "inventory", "farm"]})
    assert r.status_code == 200 and r.json()["custom"] is False


def test_nobody_hands_out_a_farm_permission_they_lack(farm, people, real_auth):
    give(people["member"], ["view", "farm_queue", "api_keys", "invite"])
    mo = as_user(people["member"])
    for scope, want in (("farm_queue", 200), ("farm_control", 403), ("farm", 403)):
        assert mo.post("/api/mobile/v1/keys", json={"name": "k", "scopes": [scope]}).status_code == want, scope
    r = mo.post("/api/team/invites", json={"email": "x1@y.example", "role": "viewer", "perms": ["view", "farm"]})
    assert r.status_code == 403


def test_the_farm_is_told_what_each_person_may_do(farm, people, real_auth):
    from app.db import session_scope
    from app.kv import set_setting, setting
    from app.models import User
    from app.services import printer_access as pa
    from app.tenant import use_team
    give(people["member"], ["view", "farm", "inventory"])
    with session_scope() as db, use_team(1):
        mail = {k: db.get(User, people[k]).email.lower() for k in ("owner", "member", "viewer")}
        set_setting(db, pa.LAST_PUSH, None)
        assert pa.push(db, 1)["rights"] is True
        body = farm.pushed[-1]
        assert body["version"] == 1, "a farm from before reads the list as it did"
        assert body["rights"][mail["owner"]] == ["watch", "queue", "control", "inventory"]
        assert body["rights"][mail["member"]] == ["watch", "queue", "control", "inventory"]
        assert body["rights"][mail["viewer"]] == ["watch"]
        assert set(body["rights"]) == set(body["people"])
        assert pa.push(db, 1) == {"unchanged": True}
        give(people["member"], ["view", "farm_queue"])
        db.expire_all()
        assert pa.push(db, 1)["rights"] is True
        assert farm.pushed[-1]["rights"][mail["member"]] == ["watch", "queue"]
        # Sent again after a while, for a farm put back to an earlier copy of itself.
        digest, _, at = setting(db, pa.LAST_PUSH).partition(" ")
        set_setting(db, pa.LAST_PUSH, f"{digest} {int(at) - pa.RESEND - 1}")
        assert "pushed" in pa.push(db, 1)
        # A farm that took the printers but not the rights (one from before) gets the list every time.
        farm.takes_rights = False
        set_setting(db, pa.LAST_PUSH, None)
        assert [pa.push(db, 1)["rights"] for _ in range(2)] == [False, False]
        farm.takes_rights = True
        assert pa.push(db, 1)["rights"] is True and pa.push(db, 1) == {"unchanged": True}


def test_a_note_of_the_last_push_from_an_older_hub_does_not_hold_the_rights_back(farm, people):
    import hashlib

    from app.db import session_scope
    from app.kv import set_setting
    from app.services import printer_access as pa
    from app.tenant import use_team
    with session_scope() as db, use_team(1):
        for old in (pa.payload(db, 1), {k: v for k, v in pa.payload(db, 1).items() if k != "rights"}):
            set_setting(db, pa.LAST_PUSH, hashlib.sha256(json.dumps(old, sort_keys=True).encode()).hexdigest())
            assert pa.push(db, 1)["rights"] is True


def test_the_shared_desktop_is_for_people_who_may_send_work(orca, real_auth, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings(), "orcaslicer_desktops", "")
    hub, path = as_user(orca["boss"]), f"/api/platform/users/{orca['member']}/orcaslicer"
    person = f"/api/team/members/{orca['member']}"
    assert hub.put(path, json={"allowed": True}).status_code == 200
    # They become a viewer: the desktop, which sends with one key for everyone, closes for them.
    assert hub.patch(person, json={"role": "viewer", "reset_perms": True}).status_code == 200
    assert GROUP not in orca["lldap"].logins["mo"]["groups"]
    assert any("may not send work" in e for e in _events(orca["member_name"]))
    r = hub.put(path, json={"allowed": True})
    assert r.status_code == 400 and "send work to the print farm" in r.json()["detail"]
    # The directory is away: nothing half done.
    hub.patch(person, json={"role": "member", "reset_perms": True})
    hub.put(path, json={"allowed": True})
    orca["lldap"].fail = True
    assert hub.patch(person, json={"role": "viewer", "reset_perms": True}).status_code == 502
    orca["lldap"].fail = False
    mine = {m["user_id"]: m["role"] for m in hub.get("/api/team").json()["members"]}
    assert mine[orca["member"]] == "member" and GROUP in orca["lldap"].logins["mo"]["groups"]
    # A desktop of their own sends with their own key, which is held to what they may do: a viewer may open it.
    monkeypatch.setattr(settings(), "orcaslicer_desktops", "per-person")
    assert hub.patch(person, json={"role": "viewer", "reset_perms": True}).status_code == 200
    assert GROUP in orca["lldap"].logins["mo"]["groups"]


@pytest.mark.parametrize("role", ["viewer", "member"])
def test_the_catalog_names_both(people, real_auth, role):
    t = as_user(people[role]).get("/api/team").json()
    assert {"farm_queue", "farm_control"} <= set(t["perm_catalog"]) and "farm" not in t["perm_catalog"]


def test_a_viewer_reads_the_shared_alerts_and_leaves_them_open(farm, people, real_auth):
    from app.db import session_scope
    from app.services import alerts
    with session_scope() as db:
        alerts.notify(db, "maintenance_due", "Alpha: grease rods", "Due", ref="roles:grease")
    val, mo = as_user(people["viewer"]), as_user(people["member"])
    give(people["viewer"])
    aid = next(a["id"] for a in val.get("/api/alerts").json()["alerts"] if a["title"] == "Alpha: grease rods")
    for path, body in (("dismiss", None), ("fixed", {"how": "x"}), ("want-filament", {"material": "PLA", "color": "#000000"})):
        r = val.post(f"/api/alerts/{aid}/{path}", json=body)
        assert r.status_code == 403, (path, r.text)
    assert val.delete("/api/alerts/filament-wanted/0").status_code == 403
    assert val.get(f"/api/alerts/{aid}").json()["state"] == "open"
    assert val.get("/api/alerts/choices").status_code == 200          # what reaches them is their own to choose
    give(people["member"], ["view", "farm_queue"])
    assert mo.post(f"/api/alerts/{aid}/dismiss").json()["state"] == "dismissed"
