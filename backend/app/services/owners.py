"""Everyone whose role on People is Owner may open the installer: the installation's own settings, updates and backups.

The sign-in service lets people into the installer by group. HUB_OWNERS_GROUP names the group in the user directory that
the installation keeps for them, and this keeps its members the same as the team's owners. The first owner, who installed
the hub, is in HUB_ADMIN_GROUP and needs nothing from here.

The group is only the outer door. The installer also asks the hub about an owner at each request (GET
/api/setup/v1/installer-access), so someone whose role has changed is out at once, whatever the group still says.
"""
import logging

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import Membership, User
from ..tenant import unscoped

log = logging.getLogger("hub.owners")

TEAM = 1          # an installation has one team (services/teams.py)


def group() -> str:
    return (settings().owners_group or "").strip()


def may_open_installer(role: str | None, platform_admin: bool) -> bool:
    """Whether the installer opens for this person. Without the group, only for the first owner."""
    return bool(platform_admin or (role == "owner" and group()))


def is_owner(db: Session, login: str) -> bool:
    """What the installer asks: is this login an owner now?"""
    role, first = _by_login(db, login).get((login or "").strip().lower(), (None, False))
    return may_open_installer(role, first)


def _by_login(db: Session, login: str | None = None) -> dict[str, tuple[str | None, bool]]:
    """Each login's role in the team, and whether it is the first owner's. A login deleted in the directory and made again
    is another person with the same name: whoever signed in last is the one it belongs to."""
    q = (select(User.username, Membership.role, User.platform_admin)
         .join(Membership, (Membership.user_id == User.id) & (Membership.team_id == TEAM), isouter=True)
         .where(User.username.is_not(None)).order_by(User.last_login_at.is_not(None), User.last_login_at, User.id))
    if login is not None:
        q = q.where(func.lower(User.username) == login.strip().lower())
    with unscoped():
        return {name.strip().lower(): (role, bool(first)) for name, role, first in db.execute(q).all() if name.strip()}


def follow(db: Session) -> dict:
    """Make the group's members the team's owners: whoever is missing joins it, anyone else leaves it."""
    from ..clients import lldap_api
    name, ld = group(), lldap_api.client()
    if not name or ld is None:
        return {"skipped": "this installation keeps no group for owners"}
    want = {login for login, (role, first) in _by_login(db).items() if role == "owner" and not first}
    have = {str(m.get("id") or "").lower(): str(m.get("id")) for m in ld.group_members(name) if m.get("id")}
    joined, left = [], []
    for uid in sorted(set(have) - want):          # who has to go first, so that a login that fails below keeps nobody in
        ld.remove_from_group(have[uid], name)
        left.append(uid)
    for uid in sorted(want - set(have)):
        if ld.user(uid) is None:
            log.warning("an owner has no login in the user directory, so the installer stays closed to them")
            continue
        ld.add_to_group(uid, name)
        joined.append(uid)
    return {"joined": len(joined), "left": len(left)}


def follow_soon(db: Session) -> None:
    """After a change on People: the worker does it right away, and every few minutes in case the directory was away."""
    if not group():
        return
    from ..jobs import enqueue
    enqueue(db, "people.owners_group", "owners-group")
