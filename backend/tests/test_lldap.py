"""Logins in LLDAP, for a hub that signs people in through Authelia (the OpenPrintHQ installer's default).

An invite to someone with no login makes one in LLDAP and a one-time link to the hub's page where they choose its
password; someone who has a login joins the hub-users group. The installer's key, and only it, may ask for such a
link for the hub's owner. LLDAP is a fake that keeps users, groups and passwords the way LLDAP does.
"""

import re

import pytest
from fastapi.testclient import TestClient

from tests.test_setup_api import TOKEN, _set, new_install  # noqa: F401  (fixture)
from tests.test_teams import as_user, people, real_auth  # noqa: F401  (fixtures)


class FakeLldap:
    group = "hub-users"

    def __init__(self):
        self.users = {"existing": {"id": "existing", "email": "known@c.example", "groups": set()}}
        self.passwords = {}
        self.deleted = []

    def user_by_email(self, email):
        for u in self.users.values():
            if u["email"] == email.strip().lower():
                return {"id": u["id"], "email": u["email"], "groups": [{"displayName": g} for g in sorted(u["groups"])]}
        return None

    def create_user(self, email, name):
        uid = re.sub(r"[^a-z0-9]", "-", email.split("@")[0].lower())
        self.users[uid] = {"id": uid, "email": email.strip().lower(), "groups": set()}
        return uid

    def add_to_group(self, uid, group=None):
        self.users[uid]["groups"].add(group or "hub-users")

    def remove_from_group(self, uid, group=None):
        self.users[uid]["groups"].discard(group or "hub-users")

    def delete_user(self, uid):
        self.deleted.append(uid)
        self.users.pop(uid, None)

    def set_password(self, uid, password):
        self.passwords[uid] = password


@pytest.fixture
def lldap(monkeypatch):
    from app.clients import lldap_api
    fake = FakeLldap()
    monkeypatch.setattr(lldap_api, "client", lambda: fake)
    return fake


def test_an_invite_to_someone_without_a_login_makes_one_and_a_password_link(people, real_auth, lldap):
    owner = as_user(people["owner"])
    r = owner.post("/api/team/invites", json={"email": "newbie@c.example", "role": "member"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["account"] == "invited" and "/account/password/" in body["signup_url"]
    assert lldap.users["newbie"]["groups"] == {"hub-users"}
    anyone = TestClient(__import__("app.main", fromlist=["app"]).app)
    path = body["signup_url"].split("://", 1)[1].split("/", 1)[1]
    page = anyone.get("/" + path)
    assert page.status_code == 200 and "Choose your password" in page.text and "newbie" in page.text
    short = anyone.post("/" + path, data={"password": "short", "again": "short"})
    assert short.status_code == 400 and lldap.passwords == {}
    differ = anyone.post("/" + path, data={"password": "a-long-password", "again": "another-long-one"})
    assert differ.status_code == 400
    done = anyone.post("/" + path, data={"password": "a-long-password", "again": "a-long-password"},
                       follow_redirects=False)
    assert done.status_code == 303 and done.headers["location"] == "/auth/logout"
    assert lldap.passwords == {"newbie": "a-long-password"}
    # It works once.
    assert anyone.get("/" + path).status_code == 410


def test_someone_with_a_login_just_joins_the_hub_users_group(people, real_auth, lldap):
    owner = as_user(people["owner"])
    r = owner.post("/api/team/invites", json={"email": "known@c.example", "role": "viewer"})
    assert r.json()["account"] == "existing" and r.json()["signup_url"] is None
    assert lldap.users["existing"]["groups"] == {"hub-users"}


def test_a_cancelled_invite_removes_the_login_nobody_finished(people, real_auth, lldap):
    owner = as_user(people["owner"])
    r = owner.post("/api/team/invites", json={"email": "never@c.example", "role": "member"})
    invite_id = r.json()["invite"]["id"]
    assert owner.delete(f"/api/team/invites/{invite_id}").status_code == 200
    assert lldap.deleted == ["never"]
    path = r.json()["signup_url"].split("://", 1)[1].split("/", 1)[1]
    assert owner.get("/" + path).status_code == 410


def _page(body):
    return "/" + body["signup_url"].split("://", 1)[1].split("/", 1)[1]


def _choose(anyone, body, password="a-long-password"):
    return anyone.post(_page(body), data={"password": password, "again": password}, follow_redirects=False).status_code


def _invited(owner, email):
    return [i for i in owner.get("/api/team").json()["invites"] if i["email"] == email]


@pytest.mark.parametrize("path", ["/api/team/invites", "/api/platform/people"])
def test_a_second_invite_lets_someone_who_never_finished_choose_a_password(people, real_auth, lldap, path):
    from app.db import session_scope
    from app.models import User
    with session_scope() as db:
        db.get(User, people["owner"]).platform_admin = True
    owner = as_user(people["owner"])
    anyone = TestClient(__import__("app.main", fromlist=["app"]).app)
    email = f"twice-{path.count('platform')}@c.example"
    first = owner.post(path, json={"email": email, "role": "viewer"}).json()
    second = owner.post(path, json={"email": email.upper(), "role": "member"}).json()
    assert second["account"] == "invited" and second["signup_url"] != first["signup_url"]
    assert [u for u in lldap.users.values() if u["email"] == email] == [lldap.users[email.split("@")[0]]], "one login"
    # One row, one working link: the older invite and its password link are over.
    assert [(i["role"], i["needs_account"]) for i in _invited(owner, email)] == [("member", True)]
    assert anyone.get("/api/invites/" + first["link"].rsplit("/", 1)[1]).status_code == 404
    assert anyone.get(_page(first)).status_code == 410
    token = second["link"].rsplit("/", 1)[1]
    assert anyone.get(f"/api/invites/{token}").json()["signup_url"] == second["signup_url"]
    assert _choose(anyone, second) == 303
    # Finished: nobody is offered a second "Create login", and a third invite says they have a login.
    assert anyone.get(f"/api/invites/{token}").json()["signup_url"] is None
    assert [i["needs_account"] for i in _invited(owner, email)] == [False]
    third = owner.post(path, json={"email": email, "role": "member"}).json()
    assert (third["account"], third["signup_url"]) == ("existing", None)
    assert owner.delete(f"/api/team/invites/{third['invite']['id']}").status_code == 200


def test_an_invite_after_the_first_expired_lets_them_choose_a_password(people, real_auth, lldap):
    from datetime import datetime, timedelta, timezone
    from app.db import session_scope
    from app.models import Invite, PasswordLink
    from sqlalchemy import select
    owner = as_user(people["owner"])
    first = owner.post("/api/team/invites", json={"email": "late@c.example", "role": "member"}).json()
    with session_scope() as db:
        past = datetime.now(timezone.utc) - timedelta(days=1)
        db.get(Invite, first["invite"]["id"]).expires_at = past
        db.execute(select(PasswordLink).where(PasswordLink.uid == "late")).scalar().expires_at = past
    second = owner.post("/api/team/invites", json={"email": "late@c.example", "role": "member"}).json()
    assert second["account"] == "invited"
    assert len(_invited(owner, "late@c.example")) == 1, "the expired one is gone from the list"
    assert _choose(TestClient(__import__("app.main", fromlist=["app"]).app), second) == 303


def test_a_password_link_from_the_owner_or_by_email_leaves_the_login_unfinished_until_used(people, real_auth, lldap):
    from app.db import session_scope
    from app.routers.account import _fresh_link
    owner = as_user(people["owner"])
    owner.post("/api/team/invites", json={"email": "slow@c.example", "role": "member"})
    with session_scope() as db:
        _fresh_link(db, "slow", "slow@c.example")
    assert owner.post("/api/team/invites", json={"email": "slow@c.example", "role": "member"}).json()["account"] == "invited"


def test_canceling_takes_back_the_way_in_of_someone_who_had_a_login(people, real_auth, lldap):
    owner = as_user(people["owner"])
    anyone = TestClient(__import__("app.main", fromlist=["app"]).app)
    # A login of their own, in no team: they leave the group again, and keep the login.
    r = owner.post("/api/team/invites", json={"email": "known@c.example", "role": "viewer"}).json()
    assert lldap.users["existing"]["groups"] == {"hub-users"}
    assert owner.delete(f"/api/team/invites/{r['invite']['id']}").status_code == 200
    assert lldap.users["existing"]["groups"] == set()
    # The same for one who chose the password and never accepted.
    r = owner.post("/api/team/invites", json={"email": "chose@c.example", "role": "member"}).json()
    assert _choose(anyone, r) == 303
    assert owner.delete(f"/api/team/invites/{r['invite']['id']}").status_code == 200
    assert "chose" not in lldap.deleted and lldap.users["chose"]["groups"] == set()


def test_someone_removed_leaves_every_group_the_hub_gave_them(people, real_auth, lldap, monkeypatch):
    from app.db import session_scope
    from app.models import User
    from app.services import apps
    monkeypatch.setattr(apps, "registered", lambda: [{"id": "orcaslicer"}, {"id": "bambustudio"}])
    with session_scope() as db:
        db.get(User, people["owner"]).platform_admin = True
        emails = {k: db.get(User, people[k]).email for k in ("member", "viewer")}
    given = {"hub-users", "orcaslicer-users", "bambustudio-users", "share-production-write"}
    owner = as_user(people["owner"])
    for who, call in (("member", lambda: owner.delete(f"/api/team/members/{people['member']}")),
                      ("viewer", lambda: owner.post(f"/api/platform/users/{people['viewer']}/remove"))):
        lldap.users[who] = {"id": who, "email": emails[who], "groups": {*given, "my-own-group"}}
        r = call()
        assert r.status_code == 200 and r.json()["hub_access_removed"], r.text
        assert lldap.users[who]["groups"] == {"my-own-group"}, "groups the hub does not give are not its to take"


def test_the_directory_is_asked_before_someone_joins_or_leaves_a_group():
    """LLDAP answers an error for someone who is already in, which made every second invite fail."""
    from app.clients.lldap_api import LldapClient
    ld = LldapClient("http://lldap", "ldap://lldap", "dc=x", "hub", "secret", "hub-users")
    asked, groups = [], []

    def gql(query, variables=None):
        if "groups {" in query and "user(" in query:
            return {"user": {"id": "ana", "groups": [{"displayName": g} for g in groups]}}
        if query.startswith("{ groups"):
            return {"groups": [{"id": 7, "displayName": "hub-users"}]}
        asked.append(query.split("{")[1].split("(")[0].strip())
        return {}
    ld.gql = gql
    ld.remove_from_group("ana")
    ld.add_to_group("ana")
    groups.append("hub-users")
    ld.add_to_group("ana")
    ld.remove_from_group("ana")
    assert asked == ["addUserToGroup", "removeUserFromGroup"]


def test_only_the_key_setup_minted_may_ask_for_the_owners_password_link(new_install, lldap):
    from app.main import app
    client = TestClient(app)
    try:
        made = client.post("/api/setup/v1/initialize", json={"farm": "openprinthq", "team_name": "Lab"},
                           headers={"Authorization": f"Bearer {TOKEN}"}).json()
        key = {"Authorization": f"Bearer {made['api_key']}"}
        lldap.users["owner"] = {"id": "owner", "email": "admin@hub.example", "groups": {"hub-admins"}}
        r = client.post("/api/setup/v1/password-link", json={"email": "admin@hub.example"}, headers=key)
        assert r.status_code == 200, r.text
        assert r.json()["user"] == "owner" and r.json()["expires_in_minutes"] == 30
        assert client.post("/api/setup/v1/password-link", json={"email": "nobody@hub.example"},
                           headers=key).status_code == 404
        # Another key with the same scopes may not.
        other = client.post("/api/mobile/v1/keys", json={"name": "other", "scopes": ["admin"], "bind_instance": False}, headers=key)
        assert other.status_code == 200, other.text
        refused = client.post("/api/setup/v1/password-link", json={"email": "admin@hub.example"},
                              headers={"Authorization": f"Bearer {other.json()['key']}"})
        assert refused.status_code == 403
    finally:
        _set(installer_key_id=None)
