"""Lasers and UV printers a team has, and what each is doing (docs/machines.md). Read only: nothing here starts, stops
or moves a machine.

A machine is asked when somebody looks and its last answer is old enough, not all day long: a laser that is off most
of the week costs nothing, and the maker's own program is not disturbed. What a machine needs to be asked with (a
token, the account's key) is locked like the connections' secrets.
"""
import ipaddress
import re
import threading
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..clients import eufymake, xtool
from ..models import CraftMachine
from .connections import decrypt, encrypt

MODELS = {**{k: {"label": v, "by": "address"} for k, v in xtool.MODELS.items()},
          **{k: {"label": v, "by": "account"} for k, v in eufymake.MODELS.items()}}
FRESH = {"address": 10, "account": 30}          # seconds an answer counts as new
OFF = {"state": "offline", "text": "Off, or not on the network"}
_busy: dict[int, threading.Lock] = {}
_guard = threading.Lock()


class MachineError(Exception):
    """The text is for the person."""


def clean_host(host: str) -> str:
    """An address on the local network, or a name. No port, no path."""
    h = (host or "").strip().strip("[]").rstrip(".")
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        if re.fullmatch(r"(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,62})(\.[A-Za-z0-9-]{1,63})*", h) and not re.fullmatch(r"[\d.]+", h):
            if h.lower() != "localhost":
                return h.lower()
        raise MachineError("Give the machine's address, such as 192.168.1.40. The machine shows it in its Wi-Fi settings.") from None
    if ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified or not ip.is_private:
        raise MachineError("That address isn't on your network. The machine shows its address in its Wi-Fi settings.")
    return str(ip)


def out(m: CraftMachine) -> dict:
    s = {k: v for k, v in (m.status or {}).items() if k not in ("token", "protocol")}
    return {"id": m.id, "model": m.model, "label": MODELS.get(m.model, {}).get("label", m.model), "name": m.name, "host": m.host,
            "status": s or {"state": "unknown", "text": "Not asked yet"},
            "seen_at": m.seen_at.isoformat() if m.seen_at else None}


def _utc(t: datetime | None) -> datetime | None:
    return t.replace(tzinfo=timezone.utc) if t and t.tzinfo is None else t


def _take(m: CraftMachine, facts: dict) -> None:
    """Keep an answer; a token in it goes with the secrets."""
    token = facts.pop("token", None)
    if token:
        m.secrets_enc = encrypt({**decrypt(m.secrets_enc), "token": token})
    # What it is stays known when one answer leaves it out.
    was = {k: v for k, v in (m.status or {}).items() if k in ("serial", "firmware", "protocol", "laser_w", "supplies", "waste_full")}
    m.status = {**was, **{k: v for k, v in facts.items() if v is not None}}
    m.seen_at = datetime.now(timezone.utc)


def _ask(model: str, host: str | None, status: dict, secrets: dict) -> dict:
    if MODELS[model]["by"] == "address":
        return xtool.read(host, model, status.get("protocol"), secrets.get("token"))
    return eufymake.read(secrets, secrets.get("region") or "us")


def refresh(db: Session, m: CraftMachine, force: bool = False) -> None:
    """Ask the machine, unless its last answer is new or somebody is asking it already."""
    now = datetime.now(timezone.utc)
    last = _utc(m.checked_at)
    if m.model not in MODELS or (not force and last and now - last < timedelta(seconds=FRESH[MODELS[m.model]["by"]])):
        return
    with _guard:
        lock = _busy.setdefault(m.id, threading.Lock())
    if not lock.acquire(blocking=False):
        return
    try:
        # Not in a transaction while the machine takes its time.
        model, host, status, secrets = m.model, m.host, dict(m.status or {}), decrypt(m.secrets_enc)
        db.commit()
        keep = {k: status[k] for k in ("serial", "firmware", "protocol", "laser_w", "supplies", "waste_full") if k in status}
        try:
            facts = _ask(model, host, status, secrets)
        except xtool.NeedsButton:
            m.status = {**keep, "state": "pairing", "text": "Wants its button pressed before it talks to this hub"}
        except xtool.PairingFailed:
            m.status = {**keep, "state": "unknown", "text": "Busy with another program"}
        except (xtool.NoAnswer, eufymake.NoAnswer) as e:
            m.status = {**keep, **OFF}
            if str(e) == "account":
                m.status = {**keep, "state": "signin", "text": "eufyMake no longer accepts the sign-in. Remove the printer and add it again"}
            elif str(e) == "server":
                m.status = {**keep, "state": "unknown", "text": "eufyMake's service doesn't answer"}
        else:
            _take(m, facts)
        m.checked_at = datetime.now(timezone.utc)
        db.commit()
    finally:
        lock.release()


def rows(db: Session) -> list[CraftMachine]:
    return list(db.execute(select(CraftMachine).order_by(CraftMachine.name, CraftMachine.id)).scalars())


def add_by_address(db: Session, model: str, name: str, host: str) -> CraftMachine:
    host = clean_host(host)
    if any(m.host == host for m in rows(db)):
        raise MachineError("That machine is here already.")
    m = CraftMachine(model=model, name=(name or "").strip()[:120] or MODELS[model]["label"], host=host, status={})
    try:
        _take(m, xtool.read(host, model))
    except xtool.NeedsButton:
        m.status = {"state": "pairing", "text": "Wants its button pressed before it talks to this hub", "protocol": "ws"}
    except xtool.PairingFailed:
        raise MachineError("The machine is busy with another program. Close xTool Studio and try again.") from None
    except xtool.NoAnswer:
        raise MachineError(f"Nothing at {host} answers as an xTool. Check that the machine is on and on the same network as "
                           "the hub, and that the address is right.") from None
    m.checked_at = datetime.now(timezone.utc)
    db.add(m)
    db.commit()
    return m


def add_by_account(db: Session, model: str, email: str, password: str, region: str, code: str | None = None,
                   step: str | None = None) -> list[CraftMachine]:
    """Sign in to the maker's service and add the account's printers that aren't here yet."""
    if region not in eufymake.REGIONS:
        raise MachineError("Choose the region of your eufyMake account.")
    found = eufymake.sign_in(email, password, region, code, decrypt(step).get("step") if step else None)
    # The account may hold the maker's older plastic printers too (V8110 and V8111).
    found = [p for p in found if p["model"] not in ("V8110", "V8111")]
    if not found:
        raise MachineError("That account has no E1. Add the printer in the eufyMake app first.")
    here = {(m.status or {}).get("serial"): m for m in rows(db) if m.model == model}
    done = []
    for p in found:
        m = here.get(p["serial"])
        if m is None:
            m = CraftMachine(model=model, name=(p["name"] or MODELS[model]["label"])[:120], status={"serial": p["serial"]})
            db.add(m)
        m.secrets_enc = encrypt({**p, "region": region})           # signed in again: the new key counts
        m.checked_at = None
        done.append(m)
    db.commit()
    return done


def pair(db: Session, m: CraftMachine) -> None:
    """Wait up to 30 seconds for a press of the machine's button."""
    if MODELS[m.model]["by"] != "address":
        raise MachineError("This machine doesn't need its button pressed.")
    host, model = m.host, m.model
    db.commit()
    try:
        facts = xtool.pair(host, model)
    except (xtool.PairingFailed, xtool.NeedsButton):
        raise MachineError("The button wasn't pressed in time, or another program is connecting. Try again.") from None
    except xtool.NoAnswer:
        raise MachineError("The machine doesn't answer. Is it on?") from None
    _take(m, facts)
    m.checked_at = datetime.now(timezone.utc)
    db.commit()
