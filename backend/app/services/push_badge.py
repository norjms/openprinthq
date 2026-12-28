"""The number on the app's icon on an Apple TV: how many alerts wait for the person it belongs to.

An Apple TV shows no notifications, only that number, so this is all it gets. The relay and Apple can read it; it goes
without a word about what the alerts are. 0 takes it away.
"""
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Alert, ApiKey, PushDevice
from ..tenant import require_team
from . import printer_access, push
from .alert_inbox import INFO, wants


def count(db: Session, user, team: int) -> int:
    n = 0
    for a in db.execute(select(Alert).where(Alert.state == "open")).scalars():
        printer = (a.subject or {}).get("printer")
        if a.kind in INFO or not wants(user, a.kind):
            continue
        if printer and not printer_access.may_use(db, {"user_id": user.id, "team_id": team}, printer):
            continue
        n += 1
    return min(n, 999)


def wanted(db: Session) -> bool:
    return db.execute(select(PushDevice.id).where(PushDevice.tv.is_(True)).limit(1)).scalar() is not None


def send(db: Session) -> dict:
    """Tells every Apple TV its number when it is another one than before."""
    url = push.relay_url(db)
    if push.mode(db) != "on" or not url or not wanted(db) or not push.relay_can(url, "badge"):
        return {"skipped": "no Apple TV to tell"}
    team, people, sent = require_team(db), {u.id: u for u in push._members(db)}, 0
    for d in db.execute(select(PushDevice).where(PushDevice.tv.is_(True))).scalars().all():
        key, user = db.get(ApiKey, d.api_key_id) if d.api_key_id else None, people.get(d.user_id)
        if user is None or (key is not None and key.revoked):
            continue
        n = count(db, user, team) if push.choice(user) == "on" else 0
        if n == (d.badge or 0) and d.badge is not None:
            continue
        try:
            res = push.send_one(url, d, None, False, "badge", badge=n)
        except Exception as e:  # noqa: BLE001
            res = f"failed: {type(e).__name__}"
        if res == "sent":
            sent += 1
            d.badge, d.last_sent_at, d.last_error = n, push.now(), None
        elif res == "gone":
            db.delete(d)
        else:
            d.last_error = res[:200]
    return {"sent": sent}
