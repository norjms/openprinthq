"""A print that feeds from a slot no spool is set for: its filament would be counted nowhere.

The filament can be changed at the printer, and a print can be started there, without the hub. The farm says so as such a
print starts (event `print_missing_spool_assignment`), and once more when it ended and could not be charged. The spool set
when the print ends is the one that is charged, so an alert at the start still leaves time to set it. The alert closes when
a spool is set there, or the print ends.
"""
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Alert

log = logging.getLogger("hub.no_spool")
REF = "alert:nospool:"
# What the farm calls the slots of a printer that has no names for them.
WORDS = {"Spool holder": "its spool holder", "Toolheads": "its toolheads"}


def _set(c) -> dict[str, set[str]] | None:
    """{printer: the slots with a spool, "ams:tray"}, or None when the farm doesn't tell."""
    try:
        names = {p.get("id"): p.get("name") for p in c._printers_raw()}
        out: dict[str, set[str]] = {}
        for x in c.lib_assignments():
            if names.get(x.get("printer_id")):
                out.setdefault(names[x["printer_id"]], set()).add(f"{x.get('ams_id')}:{x.get('tray_id')}")
        return out
    except Exception as e:  # noqa: BLE001 - no filament library, or the farm is not answering
        log.info("slot assignments: %s", e)
        return None


def _missing(keys: list[str], have: set[str]) -> bool:
    """Whether one of these slots has no spool. Without slots any spool on the printer does."""
    return any(k not in have for k in keys) if keys else not have


def told(db: Session, c, data: dict) -> bool:
    from .alerts import notify
    from .farm import _link
    who = data.get("printer_name")
    slots = str(data.get("missing_slots") or "").strip()
    keys = [k for k in str(data.get("missing_slot_keys") or "").split(",") if k]
    have = _set(c)
    # Nobody who sets no spools at all is told about each print.
    if not who or not slots or not have or not _missing(keys, have.get(who) or set()):
        return False
    where = WORDS.get(slots, slots)
    if data.get("print_over"):
        title = f"{who}: a print's filament was not counted"
        text = f"No spool was set for {where} when it ended. Set one for the next print, and take the grams of this one off its spool by hand."
    else:
        title = f"{who} prints from {where} and no spool is set there"
        text = "Set it before the print ends and its filament is counted."
    notify(db, "spool_missing", title, text, link=_link("/apps/farm/app/filament"), ref=f"{REF}{who}",
           subject={"printer": who, "slots": slots, "keys": keys, "over": bool(data.get("print_over"))})
    return True


def _open(db: Session, ref: str | None = None) -> list[Alert]:
    q = select(Alert).where(Alert.kind == "spool_missing", Alert.state == "open")
    return list(db.execute(q.where(Alert.ref == ref) if ref else q).scalars())


def print_ended(db: Session, printer: str) -> None:
    """What could not be charged is told with the end, so the alert of the start is done."""
    from .alert_inbox import close
    for a in _open(db, f"{REF}{printer}"):
        if not (a.subject or {}).get("over"):
            close(db, a, "resolved", "hub", "the print ended")


def look(db: Session) -> int:
    """Closes the alerts of the slots that got a spool."""
    from ..clients import farm
    from .alert_inbox import close
    alerts = _open(db)
    have = _set(farm()) if alerts else None
    if have is None:
        return 0
    n = 0
    for a in alerts:
        s = a.subject or {}
        if not _missing(s.get("keys") or [], have.get(s.get("printer")) or set()):
            close(db, a, "resolved", "hub", "a spool is set there now")
            n += 1
    return n
