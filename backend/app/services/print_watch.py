"""Which print each printer is on, and whether it stands still.

The farm's queue never says that a print was paused, and it knows nothing of a print started at the printer. What the
printers themselves report does, so the hub looks at them every 30 seconds (`farm.watch`): a print that pauses is an
alert, and one that goes on or ends closes it. A print that follows on a finished one, "Print again" on the printer's
screen for one, shows that the plate was cleared, however soon it started. An alarm the printer no longer reports closes
its alert. So is a door that stands open while a filament prints that needs the
warmth inside: a yellow one, after a few minutes, for the materials and the time set under Settings, Printing.

It also gives every print a short code, so a button on a phone's notification (POST /printers/{name}/answer) stops the
print it was shown for and never the one that came after it.
"""
import hashlib
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..kv import set_setting, setting
from ..models import Alert, now
from . import printer_status

KEPT = "farm_prints"       # setting: {printer: {job, since, paused}} for the printers with a print on them
# The buttons a notification can carry, by how the print is doing.
BUTTONS = {False: ("pause", "stop"), True: ("resume", "stop")}


def paused(x: dict) -> bool:
    return str(x.get("state") or "").strip().lower() in printer_status.PAUSED_STATES


def code(name: str, row: dict) -> str:
    return hashlib.sha256(f"{name}\n{row.get('job') or ''}\n{row['since']}".encode()).hexdigest()[:12]


# A look can still show a print that just ended: one is only sure to run when the next look shows it too.
SURE = timedelta(seconds=45)
# The end of the print before is told up to this long after the next one started.
LATE_END = timedelta(minutes=2)

DOOR_MINUTES = 5
# ABS, ASA, PC and nylon warp and split in a draft. PLA, PETG and TPU print better with the door open.
DOOR_MATERIALS = ["ABS", "ASA", "PA", "PC", "PPA", "PPS"]


def door_rule(db: Session) -> dict:
    """{minutes (0: never), materials}: when an open door is an alert."""
    r = setting(db, "door_rule") or {}
    return {"minutes": r.get("minutes", DOOR_MINUTES), "materials": r.get("materials", DOOR_MATERIALS)}


def clean_door_rule(minutes: int, materials: list[str]) -> dict:
    from .plates import family
    if not 0 <= minutes <= 240:
        raise ValueError("an open door alerts after 0 (never) to 240 minutes")
    return {"minutes": minutes, "materials": sorted({family(m) for m in materials[:40] if family(m)})}


def _door(db: Session, name: str, x: dict, row: dict, old: dict | None, rule: dict) -> None:
    """Keeps in `row` since when the door is open, and whether that was said."""
    from .alert_inbox import resolve
    from .alerts import notify
    from .plates import family
    old = old or {}
    material = family(x.get("material"))
    if not x.get("door_open") or not rule["minutes"] or (material and material not in rule["materials"]):
        if old.get("door_said"):
            resolve(db, f"alert:door:{name}", "the door is shut" if not x.get("door_open") else "this filament prints with the door open")
        return
    row["door"] = old.get("door") or now().isoformat()
    if old.get("door_said"):
        row["door_said"] = True
    elif material and now() - datetime.fromisoformat(row["door"]) >= timedelta(minutes=rule["minutes"]):
        row["door_said"] = True
        notify(db, "door_open", f"{name}: the door is open", f"It prints {material}, which can warp or split in a draft. Shut the door.",
               ref=f"alert:door:{name}", subject={"printer": name, "job_name": row.get("job")})


def see(db: Session, printers: list[dict]) -> dict:
    """Takes in how these printers are now and answers {printer: its print}. A printer that can't be reached keeps what
    was known about it: its print goes on without the network."""
    from ..routers.mobile import _job_label
    from .alert_inbox import resolve, resolve_prefix
    from .alerts import notify
    was = dict(setting(db, KEPT) or {})
    is_ = dict(was)
    rule = door_rule(db)
    for x in printers:
        name = x.get("name")
        if not name or x.get("online") is False:
            continue
        old, job = was.get(name), _job_label(x)
        if not x.get("busy"):
            if is_.pop(name, None) and old.get("paused"):
                resolve(db, f"alert:paused:{name}", "the print ended")
            if (old or {}).get("door_said"):
                resolve(db, f"alert:door:{name}", "the print ended")
            continue
        same = old is not None and (old.get("job") == job or not job or not old.get("job"))
        row = {"job": job or (old or {}).get("job"), "since": old["since"] if same else now().isoformat(), "paused": paused(x)}
        is_[name] = row
        if not same:
            from .farm import skip_waiting
            skip_waiting(db, name, "The plate was cleared and another print started", now() - timedelta(minutes=2))
            resolve_prefix(db, f"alert:over:{name}:", "another print started")
        elif now() - datetime.fromisoformat(row["since"]) >= SURE:
            # Started again within moments: the end of the print before was told after this one was seen.
            from .farm import skip_waiting
            skip_waiting(db, name, "The plate was cleared and another print started", datetime.fromisoformat(row["since"]) + LATE_END)
            resolve_prefix(db, f"alert:over:{name}:", "another print started")
        _door(db, name, x, row, old, rule)
        if row["paused"] and old is not None and not (same and old.get("paused")):
            notify(db, "print_paused", f"{name} paused {row['job'] or 'a print'}", x.get("error_message") or x.get("error") or "",
                   ref=f"alert:paused:{name}", subject={"printer": name, "job_name": row["job"]})
        elif old and old.get("paused") and not (same and row["paused"]):
            resolve(db, f"alert:paused:{name}", "the print goes on" if same else "another print started")
    if is_ != was:
        set_setting(db, KEPT, is_)
    return is_


def over(db: Session, name: str | None) -> None:
    """The farm says that a print ended on this printer. What prints there from now on is another print, also when it has
    the same name and started before the next look."""
    from .alert_inbox import resolve
    from .no_spool import print_ended
    if not name:
        return
    print_ended(db, name)
    was = dict(setting(db, KEPT) or {})
    if was.pop(name, None) is not None:
        set_setting(db, KEPT, was)
        resolve(db, f"alert:paused:{name}", "the print ended")
        resolve(db, f"alert:door:{name}", "the print ended")


# The farm's message of an alarm can be ahead of its list of them. An alert with an alarm_code was in the list when it came.
ALARM_SETTLES = timedelta(minutes=2)


def alarms_over(db: Session, feed: dict[str, list]) -> int:
    """Closes the alerts of alarms the printers no longer report: the farm says when an alarm starts, and only its list of
    active ones that it is over. `feed`: {printer: its active alarms}, for the printers that could be asked."""
    from .alert_inbox import _aware, close
    n = 0
    for a in db.execute(select(Alert).where(Alert.kind == "alarm", Alert.state == "open")).scalars():
        s = a.subject or {}
        rows = feed.get(s.get("printer"))
        if rows is None or (not s.get("alarm_code") and now() - _aware(a.updated_at or a.created_at) < ALARM_SETTLES):
            continue
        norm = printer_status.norm
        codes = {norm(c) for c in (s.get("code"), s.get("alarm_code")) if norm(c)}
        active = {norm(c) for r in rows for c in (r.get("code"), r.get("full_code")) if norm(c)}
        if codes & active if codes else rows:
            continue
        close(db, a, "resolved", "hub", "the printer no longer reports it")
        n += 1
    return n


def look(db: Session, printers: list[dict] | None = None) -> dict:
    """The job behind it: every printer, now."""
    if printers is None:
        from ..clients import farm
        printers = (farm().printers() or {}).get("printers") or []
    closed = alarms_over(db, {x.get("name"): x["_alarms"] for x in printers
                              if x.get("online") is not False and x.get("_alarms") is not None})
    printers = printer_status.annotate(db, printers)
    # A printer taken out of the farm has no print anymore.
    names, was = {x.get("name") for x in printers}, dict(setting(db, KEPT) or {})
    if set(was) - names:
        set_setting(db, KEPT, {k: v for k, v in was.items() if k in names})
    is_ = see(db, printers)
    from . import no_spool
    return {"printing": len(is_), "paused": sum(1 for r in is_.values() if r["paused"]), "alarms_over": closed,
            "spools_set": no_spool.look(db)}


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
