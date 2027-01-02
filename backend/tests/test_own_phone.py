"""Everybody on a hub connects their own phone (2027-01-02): whoever is signed in, whatever their role, makes a code for
themselves. The phone acts as them, is held to what they may do at each request, and ends when they leave. A key, a
phone's or a TV's included, never connects another phone without the right to make keys."""
from urllib.parse import parse_qs, urlparse

import pytest

from app.models import ROLE_PERMS
from tests.test_farm_roles import give
from tests.test_mobile_api import H, _key
from tests.test_printer_access import farm  # noqa: F401  (fixture)
from tests.test_teams import as_user, client, people, real_auth  # noqa: F401  (fixtures)

P = "/api/mobile/v1"
CONTROL = f"{P}/printers/Alpha/command"


@pytest.fixture(autouse=True)
def no_limit():
    from app.routers import mobile
    mobile._pair_hits.clear()


def printers(user_id, keys):
    from app.db import session_scope
    from app.services.teams import membership
    from app.tenant import unscoped
    with session_scope() as db, unscoped():
        membership(db, 1, user_id).printers = keys


def code_of(made):
    return parse_qs(urlparse(made["url"]).query)["code"][0]


def connect(who, access="act", phone="a-phone-0001"):
    """Make a code in who's browser and confirm it on a phone. Returns the phone's headers and what it was told."""
    r = who.post(f"{P}/pairings", json={"access": access, "days": 30})
    assert r.status_code == 200, r.text
    c = client()
    told = c.get(f"{P}/pair/{code_of(r.json())}").json()
    got = c.post(f"{P}/pair/{code_of(r.json())}/claim", json={"device": "Pixel"}, headers={"X-Hub-Instance": phone})
    assert got.status_code == 200, got.text
    return H(got.json()["key"], phone), {**told, "pairing": r.json()["id"]}


def perms(phone):
    return set(client().get(f"{P}/me", headers=phone).json()["perms"]) - {"farm"}        # the old name for two


@pytest.mark.parametrize("role", ["viewer", "member", "admin", "owner"])
def test_each_role_connects_a_phone_that_does_what_they_may(farm, people, real_auth, role):
    give(people["member"], role=role)
    printers(people["member"], None)
    who, may = as_user(people["member"]), set(ROLE_PERMS[role])
    want = {"viewer": ["view"]}.get(role, ["view", "act", "all"])
    assert who.get(f"{P}/devices").json() == {"choices": want, "devices": []} or role in ("admin", "owner")
    for access in want:
        phone, told = connect(who, access, f"phone-of-{role}-{access}")
        assert told["made_by"] and told["access"] == access
        expect = {"view": {"view"}, "act": may & set(ROLE_PERMS["member"]), "all": may - {"api_keys"}}[access]
        assert perms(phone) == expect, (role, access)
        # Seeing comes with every one of them; running a printer only where the person may.
        assert client().get(f"{P}/printers", headers=phone).status_code == 200
        r = client().post(CONTROL, json={"command": "pause"}, headers=phone)
        assert (r.status_code != 403) == ("farm_control" in expect), r.text
        # And no phone makes a key or connects another phone, not even an owner's.
        for path, body in ((f"{P}/pairings", {"access": "view"}), (f"{P}/keys", {"name": "x", "scopes": ["read"]}), ("/api/keys", {"name": "x"})):
            assert client().post(path, json=body, headers=phone).status_code == 403, path


def test_a_viewer_is_not_offered_more_than_looking(people, real_auth):
    val = as_user(people["viewer"])
    assert val.get(f"{P}/devices").json()["choices"] == ["view"]
    r = val.post(f"{P}/pairings", json={"access": "act"})
    assert r.status_code == 403 and "choose View only" in r.json()["detail"]
    phone, told = connect(val, "view")
    assert told["can"] == ["See printers and cameras, the queue, plate checks, orders, stock and the store"]
    give(people["viewer"], role="admin")                     # a view-only phone stays one when its person may do more
    assert perms(phone) == {"view"}


def test_picked_permissions_are_enough_for_a_phone_that_acts(farm, people, real_auth):
    give(people["member"], ["view", "farm_queue"])           # no role's whole set: that used to be refused
    printers(people["member"], None)
    phone, told = connect(as_user(people["member"]))
    assert perms(phone) == {"view", "farm_queue"}
    assert told["can"][1:] == ["Change the queue and quotes"]
    assert client().post(CONTROL, json={"command": "pause"}, headers=phone).status_code == 403
    _, told = connect(as_user(people["member"]), "all", "a-phone-0002")
    assert told["can"] == ["Everything you can do in the hub"]


def test_the_words_on_the_phone_are_as_before_for_a_member(people, real_auth):
    from app.routers.mobile import ACCESS
    give(people["member"], role="member")
    _, told = connect(as_user(people["member"]))
    assert told["can"] == ACCESS["act"][1]


def test_the_phone_follows_its_person(farm, people, real_auth):
    give(people["member"], role="member")
    printers(people["member"], [])                           # nobody picked printers yet
    mo = as_user(people["member"])
    assert mo.get(f"{P}/devices").json()["choices"] == ["view", "act", "all"]
    phone, _ = connect(mo)
    names = lambda: [x["name"] for x in client().get(f"{P}/printers", headers=phone).json()["printers"]]  # noqa: E731
    assert names() == [] and not perms(phone) & {"farm_queue", "farm_control"}
    printers(people["member"], ["2"])
    assert names() == ["Beta"] and "farm_control" in perms(phone)
    assert client().post(CONTROL, json={"command": "pause"}, headers=phone).status_code == 404
    give(people["member"], role="viewer")                    # less for the person is less for the phone, at once
    assert perms(phone) == {"view"}


def test_the_phone_ends_when_its_person_is_removed_and_stays_out(people, real_auth):
    from app.db import session_scope
    from app.models import Membership
    from app.tenant import unscoped
    mo, ann = as_user(people["member"]), as_user(people["owner"])
    phone, _ = connect(mo)
    waiting = mo.post(f"{P}/pairings", json={"access": "view"}).json()
    assert ann.delete(f"/api/team/members/{people['member']}").status_code == 200
    assert client().get(f"{P}/me", headers=phone).status_code == 401
    r = client().post(f"{P}/pair/{code_of(waiting)}/claim", json={}, headers={"X-Hub-Instance": "a-phone-0009"})
    assert r.status_code == 403                              # a code they left behind opens nothing
    with session_scope() as db, unscoped():                  # back again later: the old phone isn't
        db.add(Membership(team_id=1, user_id=people["member"], role="member", printers=None))
    assert client().get(f"{P}/me", headers=phone).status_code == 401


def test_codes_and_phones_are_ones_own(people, real_auth):
    mo, val, ann = (as_user(people[x]) for x in ("member", "viewer", "owner"))
    phone, told = connect(mo)
    code = mo.post(f"{P}/pairings", json={"access": "view"}).json()
    for path in (f"{P}/pairings/{code['id']}", f"{P}/pairings/{told['pairing']}"):
        assert val.get(path).status_code == 404 and val.delete(path).status_code == 404
        assert client().get(path, headers=phone).status_code == 404      # nor for the phone's own key
    assert mo.get(f"{P}/pairings/{code['id']}").json()["state"] == "waiting"
    assert ann.get(f"{P}/pairings/{code['id']}").status_code == 200      # who manages keys sees them all
    assert mo.delete(f"{P}/pairings/{code['id']}").status_code == 200

    mine = mo.get(f"{P}/devices").json()["devices"]
    assert [(d["kind"], d["name"], d["person"], d["mine"]) for d in mine] == [("phone", "Pixel (QR)", "Mo Member", True)]
    assert val.get(f"{P}/devices").json()["devices"] == []
    assert client().get(f"{P}/devices", headers=phone).json() == {"choices": [], "devices": []}
    there = next(d for d in ann.get(f"{P}/devices").json()["devices"] if d["id"] == mine[0]["id"])
    assert there["person"] == "Mo Member" and not there["mine"]
    assert "key" not in str(mine) and "prefix" not in str(mine)

    url = f"{P}/devices/{mine[0]['id']}"
    assert val.delete(url).status_code == 404 and client().delete(url, headers=phone).status_code == 404
    assert client().get(f"{P}/me", headers=phone).status_code == 200
    assert mo.delete(url).status_code == 200
    assert client().get(f"{P}/me", headers=phone).status_code == 401
    assert mo.get(f"{P}/devices").json()["devices"] == [] and mo.delete(url).status_code == 404
    phone, _ = connect(mo)                                   # an owner takes off anybody's
    mine = mo.get(f"{P}/devices").json()["devices"]
    assert ann.delete(f"{P}/devices/{mine[0]['id']}").status_code == 200
    assert client().get(f"{P}/me", headers=phone).status_code == 401


def test_devices_takes_off_phones_and_nothing_else(people, real_auth):
    """A program's key isn't a device: Devices neither shows nor ends it, for anybody."""
    from app.db import session_scope
    from app.models import ApiKey
    from sqlalchemy import select
    raw = _key(["read"], user_id=people["member"])
    with session_scope() as db:
        kid = db.execute(select(ApiKey.id).where(ApiKey.prefix == raw.split("_")[1])).scalar()
    for who in (as_user(people["member"]), as_user(people["owner"])):
        assert kid not in [d["id"] for d in who.get(f"{P}/devices").json()["devices"]]
        assert who.delete(f"{P}/devices/{kid}").status_code == 404
    for path, body in ((f"{P}/keys", {"name": "x", "scopes": ["read"]}), (f"{P}/tv/approve", {"code": "ABCD-EFGH"}), (f"{P}/desktop/codes", {"hours": 1})):
        assert as_user(people["member"]).post(path, json=body).status_code == 403, path       # still for who manages keys


def test_nobody_outside_the_team_connects_a_phone(people, real_auth):
    assert as_user(people["outsider"]).post(f"{P}/pairings", json={"access": "view"}).status_code == 403
    assert client().post(f"{P}/pairings", json={"access": "view"}).status_code == 401
