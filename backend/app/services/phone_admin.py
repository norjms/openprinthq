"""The hub's admin pages (people, connections, devices, settings) in the app on an iPad.

A phone's key never holds what those pages need, and a key has no password to type. So the app asks for a one-time address
(POST /api/mobile/v1/admin) and opens it in the device's browser. There its person signs in with their password on the
hub's own sign-in page and says yes (/phone-admin). From then on, for MINUTES, that one key may use the calls listed in
web_pages.ADMIN with everything the person may do. Everywhere else the key stays what it was, the app never sees the
password, and the time isn't extended by using it.
"""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ApiKey, PhoneAdmin

MINUTES = 10
HEADER = "Admin-Closed"
CLOSED = "The admin pages are closed on this device. Open them with your password."


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _left(t: datetime | None) -> int:
    if not t:
        return 0
    return max(0, int(((t if t.tzinfo else t.replace(tzinfo=timezone.utc)) - _now()).total_seconds()))


def _hash(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def ask(db: Session, k: ApiKey) -> str:
    """A new one-time code for this key. The one before stops working."""
    row = db.get(PhoneAdmin, k.id)
    if not row:
        row = PhoneAdmin(key_id=k.id)
        db.add(row)
    code = secrets.token_urlsafe(32)
    row.code_hash, row.code_until = _hash(code), _now() + timedelta(minutes=MINUTES)
    return code


def asked(db: Session, code: str) -> ApiKey | None:
    """The key a code was made for, while the code is good."""
    row = db.execute(select(PhoneAdmin).where(PhoneAdmin.code_hash == _hash(code))).scalar()
    k = db.get(ApiKey, row.key_id) if row and _left(row.code_until) else None
    return k if k and not k.revoked else None


def open_for(db: Session, k: ApiKey) -> None:
    row = db.get(PhoneAdmin, k.id)
    row.code_hash = row.code_until = None
    row.open_until = _now() + timedelta(minutes=MINUTES)


def seconds(db: Session, key_id: int | None) -> int:
    row = db.get(PhoneAdmin, key_id) if key_id else None
    return _left(row.open_until) if row else 0


def is_open(db: Session, k: ApiKey) -> bool:
    return bool(k.user_id and k.instance_id and seconds(db, k.id))


def for_this(db: Session, k: ApiKey) -> bool:
    """Whether the admin pages have anything for the person behind this key."""
    from .teams import membership
    m = membership(db, k.team_id, k.user_id) if k.user_id and k.instance_id else None
    return bool(m and {"settings", "connections", "api_keys", "invite", "people", "team"} & set(m.effective_perms))


def close(db: Session, key_id: int | None) -> None:
    row = db.get(PhoneAdmin, key_id) if key_id else None
    if row:
        row.open_until = row.code_hash = row.code_until = None
