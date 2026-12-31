"""An owner made on People may open the installer (services/owners.py): the hub keeps a group in the user directory for
them, and the installer asks the hub about each of them, so it ends the moment their role does. The first owner, who
installed the hub, stays: nobody else changes their role or removes them. LLDAP is a fake that keeps logins and groups."""
import secrets
from datetime import datetime, timedelta, timezone

import pytest

from app.clients.base import ApiError
from tests.test_teams import as_user, client, key_for, H, people, real_auth  # noqa: F401  (fixtures)
from tests.test_update_notices import installer  # noqa: F401  (fixture)

GROUP = "hub-owners"


class Directory:
    def __init__(self):
        self.logins, self.fail = {}, False

    def _check(self):
        if self.fail:
            raise ApiError("lldap", None, "LLDAP did not answer: ConnectError")

    def user(self, uid):
        self._check()
        return {"id": uid} if uid in self.logins else None

    def user_by_email(self, email):
        return None

    def group_members(self, name):
        self._check()
        return [{"id": u, "email": ""} for u, groups in self.logins.items() if name in groups]

    def add_to_group(self, uid, group=None):
        self._check()
        self.logins[uid].add(group)

    def remove_from_group(self, uid, group=None):
        self._check()
        self.logins[uid].discard(group)


@pytest.fixture
def hub(monkeypatch, people):  # noqa: F811
    from app.clients import lldap_api
    from app.config import settings
    from app.db import session_scope
    from app.models import Membership, User
    from app.tenant import unscoped
    fake, tag = Directory(), secrets.token_hex(3)
    monkeypatch.setattr(lldap_api, "client", lambda: fake)
    monkeypatch.setattr(settings(), "owners_group", GROUP)
    names = {}
    with session_scope() as db, unscoped():
        first = User(sub=f"first-{tag}", email=f"first-{tag}@shop.example", name="First Owner", platform_admin=True)
        db.add(first)
        db.flush()
        db.add(Membership(team_id=1, user_id=first.id, role="owner"))
        for who, u in (("first", first), *((w, db.get(User, people[w])) for w in ("owner", "member", "viewer"))):
            u.username = names[who] = f"{who}-{tag}"
            fake.logins[u.username] = {"hub-users"}
        first_id = first.id
    return {**people, "first": first_id, "names": names, "directory": fake}


def _follow():
    from app.db import session_scope
    from app.services import owners
    with session_scope() as db:
        return owners.follow(db)


def _members(hub):
    return {u for u, groups in hub["directory"].logins.items() if GROUP in groups}


def _allowed(installer, login):  # noqa: F811
    r = client().get("/api/setup/v1/installer-access", params={"login": login}, headers=installer)
    assert r.status_code == 200, r.text
    return r.json()["allowed"]


def test_the_group_holds_the_owners_and_nobody_else(hub):
    names = hub["names"]
    hub["directory"].logins["a-stranger"] = {GROUP}                # put there by hand: the hub's list is the one that counts
    hub["directory"].logins[names["member"]].add(GROUP)
    _follow()
    # The first owner has a group of their own (hub-admins), which the hub doesn't touch.
    assert names["owner"] in _members(hub) and not {names["first"], names["member"], names["viewer"], "a-stranger"} & _members(hub)
    assert _follow() == {"joined": 0, "left": 0}


def test_a_changed_role_counts_for_the_installer_at_once(hub, installer, real_auth):  # noqa: F811
    names, owner = hub["names"], as_user(hub["owner"])
    assert _allowed(installer, names["owner"]) and _allowed(installer, names["first"])
    assert _allowed(installer, names["owner"].upper())             # the directory and the hub may write it differently
    assert not any(_allowed(installer, n) for n in (names["member"], names["viewer"], "nobody-here"))
    assert owner.patch(f"/api/team/members/{hub['member']}", json={"role": "admin"}).status_code == 200
    assert not _allowed(installer, names["member"])                # Admin is not enough
    assert owner.patch(f"/api/team/members/{hub['member']}", json={"role": "owner"}).status_code == 200
    assert _allowed(installer, names["member"])
    hub["directory"].fail = True                                   # whether or not the directory answers
    assert owner.patch(f"/api/team/members/{hub['member']}", json={"role": "admin"}).status_code == 200
    assert not _allowed(installer, names["member"])
    assert owner.patch(f"/api/team/members/{hub['member']}", json={"role": "owner"}).status_code == 200
    assert owner.delete(f"/api/team/members/{hub['member']}").status_code == 200
    assert not _allowed(installer, names["member"])


def test_only_the_installers_own_key_may_ask(hub, real_auth):  # noqa: F811
    path = f"/api/setup/v1/installer-access?login={hub['names']['owner']}"
    assert client().get(path).status_code == 401
    assert client().get(path, headers=H(key_for(1, hub["first"], ("read", "write", "admin", "owner")))).status_code == 403
    assert as_user(hub["first"]).get(path).status_code == 403


def test_a_login_made_again_for_someone_else_is_not_the_owner_it_was(hub, installer):  # noqa: F811
    from app.db import session_scope
    from app.models import User
    from app.tenant import unscoped
    now = datetime.now(timezone.utc)
    with session_scope() as db, unscoped():
        db.get(User, hub["owner"]).last_login_at = now - timedelta(days=9)
        db.add(User(sub=f"again-{secrets.token_hex(3)}", username=hub["names"]["owner"], name="Someone New", last_login_at=now))
    assert not _allowed(installer, hub["names"]["owner"])
    _follow()
    assert hub["names"]["owner"] not in _members(hub)


def test_the_first_owner_stays(hub, real_auth):  # noqa: F811
    added, first = as_user(hub["owner"]), as_user(hub["first"])
    path = f"/api/team/members/{hub['first']}"
    for r in (added.patch(path, json={"role": "viewer"}), added.delete(path)):
        assert r.status_code == 403 and "first owner" in r.json()["detail"]
    shown = {m["user_id"]: m["first_owner"] for m in added.get("/api/team").json()["members"]}
    assert shown[hub["first"]] is True and shown[hub["owner"]] is False
    # No password link for them either, and no other page of the whole hub.
    assert added.post(f"/api/account/password-link/{hub['first']}").status_code == 403
    assert added.get("/api/platform/users").status_code == 403
    assert first.patch(f"/api/team/members/{hub['owner']}", json={"role": "member"}).status_code == 200


def test_the_pages_offer_the_installer_only_where_it_opens(hub, monkeypatch, real_auth):  # noqa: F811
    from app.config import settings

    def offered():
        return {w: as_user(hub[w]).get("/api/updates/v1").json()["opens_installer"] for w in ("first", "owner", "member", "viewer")}

    assert offered() == {"first": True, "owner": True, "member": False, "viewer": False}
    assert as_user(hub["owner"]).get("/api/team").json()["owners_open_installer"] is True
    # An installation without the group, such as one with an older installer: as it was.
    monkeypatch.setattr(settings(), "owners_group", "")
    assert offered() == {"first": True, "owner": False, "member": False, "viewer": False}
    assert as_user(hub["owner"]).get("/api/team").json()["owners_open_installer"] is False
    assert "skipped" in _follow()


def test_a_change_on_people_reaches_the_directory(hub, real_auth):  # noqa: F811
    from sqlalchemy import func, select
    from app.db import session_scope
    from app.models import Job
    from app.tenant import unscoped

    def jobs():
        with session_scope() as db, unscoped():
            return db.execute(select(func.count()).select_from(Job).where(Job.kind == "people.owners_group")).scalar()

    owner = as_user(hub["owner"])
    before = jobs()
    assert owner.patch(f"/api/team/members/{hub['member']}", json={"role": "owner"}).status_code == 200
    assert jobs() >= max(before, 1)
    _follow()
    assert hub["names"]["member"] in _members(hub)
    assert owner.delete(f"/api/team/members/{hub['member']}").status_code == 200
    _follow()
    assert hub["names"]["member"] not in _members(hub)
