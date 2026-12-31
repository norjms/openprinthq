"""Two-factor sign-in, which each person turns on for their own login (docs/sign-in.md).

The sign-in service (OpenPrintHQ's build of Authelia) makes the keys, keeps them and asks for the codes, wherever a
sign-in is asked for. The hub has the pages for it (routers/two_factor.py) and tells the service what to do, as itself:
with the client secret it signs people in with, over the installation's own network, as for a connected computer.

The recovery codes are the hub's: ten per person, shown once. Only a salted hash of each is kept. One of them, with the
password, turns two-factor sign-in off for that login, and then all ten are gone.
"""
import hashlib
import hmac
import logging
import re
import secrets
import time
from datetime import datetime, timezone

import httpx
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..clients import lldap_api
from ..config import settings
from . import signin

log = logging.getLogger("hub.two_factor")

CODES = 10
ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"     # nothing that reads as something else
_known: tuple[float, bool] = (0.0, False)


class WrongCode(Exception):
    """The app shows another code."""


class StartAgain(Exception):
    """The key was shown too long ago, or two-factor sign-in is on already."""


def _ask(what: str, body: dict, cookie: str | None = None) -> httpx.Response:
    s = settings()
    headers = signin._headers(cookie or "")
    if not cookie:
        del headers["Cookie"]
    try:
        with signin._sync() as c:
            r = c.post(f"{s.signin_url.rstrip('/')}/api/openprinthq/two-factor/{what}", json=body, headers=headers,
                       auth=(s.oidc_client_id, s.oidc_client_secret))
    except httpx.HTTPError as e:
        log.warning("the sign-in service does not answer: %s", type(e).__name__)
        raise signin.Unavailable from e
    if r.status_code >= 500:
        log.warning("two-factor sign-in, %s: the sign-in service answered %s", what, r.status_code)
        raise signin.Unavailable
    return r


def available() -> bool:
    """Whether this hub has it: its sign-in service is OpenPrintHQ's, new enough, and its logins are in LLDAP, where a
    password can be checked. Remembered, since every page asks."""
    global _known
    if not signin.one_sign_in() or lldap_api.client() is None:
        return False
    until, yes = _known
    if time.monotonic() < until:
        return yes
    try:
        yes = _ask("people", {}).status_code == 200
    except signin.Unavailable:
        return yes
    _known = (time.monotonic() + (600 if yes else 60), yes)
    return yes


def people() -> dict[str, datetime]:
    """Who has it on, by login in small letters, and since when."""
    r = _ask("people", {})
    if r.status_code != 200:
        log.warning("two-factor sign-in: the sign-in service answered %s", r.status_code)
        raise signin.Unavailable
    rows = (r.json().get("data") or {}).get("people") or []
    return {p["username"].lower(): datetime.fromtimestamp(p["since"], timezone.utc) for p in rows}


def start(login: str) -> tuple[str, str]:
    """A key for this person's authenticator app: (the key, what its QR code says). The same one for a few minutes."""
    r = _ask("start", {"username": login})
    if r.status_code == 409:
        raise StartAgain
    if r.status_code != 200:
        raise signin.Unavailable
    d = r.json()["data"]
    return d["key"], d["uri"]


def confirm(login: str, code: str, cookie: str | None) -> None:
    """Turn it on, with the first code the app shows. The browser that does it is not asked for another."""
    r = _ask("confirm", {"username": login, "code": code}, cookie)
    if r.status_code == 422:
        raise WrongCode
    if r.status_code == 410:
        raise StartAgain
    if r.status_code != 200:
        raise signin.Unavailable
    signin.forget(cookie)


def turn_off(db: Session, login: str) -> None:
    """Off for this login, and its recovery codes are gone. The caller commits."""
    from ..models import RecoveryCodes
    if _ask("off", {"username": login}).status_code != 200:
        raise signin.Unavailable
    db.execute(delete(RecoveryCodes).where(func.lower(RecoveryCodes.uid) == login.lower()))


# ---------- recovery codes ----------

def _plain(code: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (code or "").lower())


def _hash(code: str, salt: str) -> str:
    return hashlib.scrypt(_plain(code).encode(), salt=bytes.fromhex(salt), n=2 ** 14, r=8, p=1, dklen=32).hex()


def new_codes(db: Session, login: str) -> list[str]:
    """Ten new codes in place of the ones before. The caller commits, and shows them this once."""
    from ..models import RecoveryCodes
    codes = ["".join(secrets.choice(ALPHABET) for _ in range(8)) for _ in range(CODES)]
    salt = secrets.token_hex(16)
    db.execute(delete(RecoveryCodes).where(func.lower(RecoveryCodes.uid) == login.lower()))
    db.add(RecoveryCodes(uid=login.lower(), salt=salt, hashes=[_hash(c, salt) for c in codes]))
    db.flush()
    return [f"{c[:4]}-{c[4:]}" for c in codes]


def is_code(db: Session, login: str, code: str) -> bool:
    from ..models import RecoveryCodes
    row = db.scalars(select(RecoveryCodes).where(func.lower(RecoveryCodes.uid) == login.lower())).first()
    if row is None or len(_plain(code)) != 8:
        return False
    given = _hash(code, row.salt)
    return any([hmac.compare_digest(given, h) for h in row.hashes])
