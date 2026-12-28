"""Which print each printer is on, and whether it stands still.

The farm's queue never says that a print was paused, and it knows nothing of a print started at the printer. What the
printers themselves report does, so the hub looks at them every 30 seconds (`farm.watch`): a print that pauses is an
alert, and one that goes on or ends closes it.

It also gives every print a short code, so a button on a phone's notification (POST /printers/{name}/answer) stops the
print it was shown for and never the one that came after it.
"""
import hashlib

from sqlalchemy.orm import Session

from ..kv import set_setting, setting
from ..models import now
from . import printer_status

KEPT = "farm_prints"       # setting: {printer: {job, since, paused}} for the printers with a print on them
# The buttons a notification can carry, by how the print is doing.
BUTTONS = {False: ("pause", "stop"), True: ("resume", "stop")}


def paused(x: dict) -> bool:
    return str(x.get("state") or "").strip().lower() in printer_status.PAUSED_STATES


def code(name: str, row: dict) -> str:
    return hashlib.sha256(f"{name}\n{row.get('job') or ''}\n{row['since']}".encode()).hexdigest()[:12]


def see(db: Session, printers: list[dict]) -> dict:
    """Takes in how these printers are now and answers {printer: its print}. A printer that can't be reached keeps what
    was known about it: its print goes on without the network."""
    from ..routers.mobile import _job_label
    from .alert_inbox import resolve
    from .alerts import notify
    was = dict(setting(db, KEPT) or {})
    is_ = dict(was)
    for x in printers:
        name = x.get("name")
        if not name or x.get("online") is False:
            continue
        old, job = was.get(name), _job_label(x)
        if not x.get("busy"):
            if is_.pop(name, None) and old.get("paused"):
                resolve(db, f"alert:paused:{name}", "the print ended")
            continue
        same = old is not None and (old.get("job") == job or not job or not old.get("job"))
        row = {"job": job or (old or {}).get("job"), "since": old["since"] if same else now().isoformat(), "paused": paused(x)}
        is_[name] = row
        if row["paused"] and old is not None and not (same and old.get("paused")):
            notify(db, "print_paused", f"{name} paused {row['job'] or 'a print'}", x.get("error_message") or x.get("error") or "",
                   ref=f"alert:paused:{name}", subject={"printer": name, "job_name": row["job"]})
        elif old and old.get("paused") and not (same and row["paused"]):
            resolve(db, f"alert:paused:{name}", "the print goes on" if same else "another print started")
    if is_ != was:
        set_setting(db, KEPT, is_)
    return is_


def look(db: Session, printers: list[dict] | None = None) -> dict:
    """The job behind it: every printer, now."""
    if printers is None:
        from ..clients import farm
        printers = (farm().printers() or {}).get("printers") or []
    printers = printer_status.annotate(db, printers)
    # A printer taken out of the farm has no print anymore.
    names, was = {x.get("name") for x in printers}, dict(setting(db, KEPT) or {})
    if set(was) - names:
        set_setting(db, KEPT, {k: v for k, v in was.items() if k in names})
    is_ = see(db, printers)
    return {"printing": len(is_), "paused": sum(1 for r in is_.values() if r["paused"])}


def one(db: Session, c, name: str) -> dict:
    """A printer's print right now: {name, print (its code, None without one), paused, buttons}."""
    from ..clients.farm_base import printer_allows
    x = printer_status.annotate(db, [c.printer(name)])[0]
    name = x.get("name") or name
    row = see(db, [x]).get(name)
    if row is None or x.get("online") is False:
        return {"name": name, "print": None, "paused": False, "buttons": []}
    return {"name": name, "print": code(name, row), "paused": row["paused"],
            "buttons": [b for b in BUTTONS[row["paused"]] if printer_allows(x, b)]}


def answer(db: Session, c, name: str, print_: str, do: str) -> str:
    """Do what a notification's button says to the print it was shown for; answers what was done. ValueError when that
    print is over, or is already past it."""
    p = one(db, c, name)
    if p["print"] is None:
        raise ValueError(f"{p['name']} isn't printing anymore")
    if p["print"] != print_:
        raise ValueError(f"{p['name']} is on another print now. Nothing was changed")
    if do == "resume":
        from . import paused as paused_print
        return paused_print.go_on(c, p["name"])
    if do == "pause" and p["paused"]:
        return "Paused already"
    if do not in p["buttons"]:
        raise ValueError(f"{p['name']} can't do that over the network")
    c.command(p["name"], do)
    return {"pause": "Paused", "stop": "Stopped"}[do]
