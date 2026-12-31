"""Release trains and automatic updates (docs/updates.md): the owner's answers, kept here, and how updates stand.

The hub never updates itself and never needs the installer. It keeps which train the installation follows, whether
new versions are installed without asking, and the last press of a button; whoever runs the installation (the
OpenPrintHQ installer) reads those with its key, does the work and says how it went.
"""

import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from ..models import Installation

TRAINS = {
    "stable": ("Stable", "Versions that ran on Beta for a while first. Changes least often."),
    "beta": ("Beta", "Each new version as soon as it is out."),
    "nightly": ("Nightly", "The newest work, made every night. It passed the automatic tests, and nobody has used it yet."),
}
DEFAULT_TRAIN = "stable"
KINDS = ("check", "install")
# The installer says how things stand at least once a minute; quiet for longer than this, it is not there.
QUIET = timedelta(minutes=5)
# A press nobody took by then is dropped, so an installer that comes back days later does not act on it.
REQUEST_LASTS = timedelta(minutes=15)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(at: datetime | None) -> datetime | None:
    return at if at is None or at.tzinfo else at.replace(tzinfo=timezone.utc)


def train(row: Installation | None) -> str:
    """The train the owner chose. Until they choose, Stable; while the installer finds nothing on Stable at all,
    Beta, so that a new hub is never left without updates and security fixes."""
    if row and row.release_train in TRAINS:
        return row.release_train
    has = ((row.update_status if row else None) or {}).get("trains") or {}
    return "beta" if has.get("beta") and not has.get("stable") else DEFAULT_TRAIN


def request(row: Installation | None) -> dict | None:
    """The press the installer has not taken yet."""
    asked = row.update_request if row else None
    if not asked:
        return None
    try:
        at = datetime.fromisoformat(asked["at"])
    except (KeyError, TypeError, ValueError):
        return None
    return asked if _now() - at < REQUEST_LASTS else None


def ask(row: Installation, kind: str) -> dict:
    row.update_request = {"id": secrets.token_hex(8), "kind": kind, "at": _now().isoformat()}
    return row.update_request


def answering(row: Installation | None) -> bool:
    """Whether an installer that knows about trains looks after this hub now."""
    at = _aware(row.update_status_at) if row else None
    return at is not None and _now() - at < QUIET


def for_installer(db: Session, row: Installation) -> dict:
    from . import alerts
    zone = alerts.rules(db).get("timezone") or "America/Chicago"
    return {"train": train(row), "automatic": bool(row.auto_update), "timezone": zone, "request": request(row)}


def heard(row: Installation, status: dict, request_done: str | None) -> None:
    row.update_status, row.update_status_at = status, _now()
    if request_done and (row.update_request or {}).get("id") == request_done:
        row.update_request = None
