"""A print that a power cut stopped: which one it was, and what still can be done for it.

When a printer drops off during a print, its alert keeps the job. Once the printer is back and the print doesn't run, the
alert stays, says so, and offers what fits: the printer's own resume (a Bambu Lab printer that comes back paused), a
Klipper printer's own macro for it, or printing it again. A person picks; nothing here moves a printer by itself.

A power cut often takes the hub too. Then no event says that anything stopped, so the hub keeps a note of what is printing
and compares it with the printers when the note is older than it can be while the hub runs.
"""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..kv import set_setting, setting
from ..models import Alert, FarmJob, PlateCheck

SETTLE = timedelta(seconds=90)      # a printer that just came back first says what it does a little later
GAP = timedelta(minutes=7)          # the note is written every 2 minutes: older than this, the hub was off
NOTE = "farm_was_printing"


def _ref(name: str) -> str:
    return f"alert:printer_offline:{name}"


def running(db: Session, name: str | None) -> dict:
    """The alert's subject for the job a printer is on, as it goes offline."""
    fj = db.scalar(select(FarmJob).where(FarmJob.printer_name == name, FarmJob.status.in_(("printing", "paused", "resuming")))
                   .order_by(FarmJob.id.desc()))
    return {"job": fj.external_id, "job_name": fj.name, "back": None, "lost": None} if fj else {}


def job_of(db: Session, a: Alert) -> FarmJob | None:
    ext = (a.subject or {}).get("job")
    return db.scalar(select(FarmJob).where(FarmJob.external_id == str(ext))) if ext else None


def _tell(db: Session, name: str, subject: dict, paused: bool):
    from .alerts import notify
    from .farm import _link
    what = subject.get("job_name") or "its print"
    notify(db, "printer_offline", f"{name} is back, but its print didn't go on",
           f"{what} is paused. Look at the plate, then resume it or print it again." if paused else
           f"{what} stopped. Look at the plate, then choose what to do with it.",
           link=_link(), ref=_ref(name), subject={**subject, "lost": True})


def follow(db: Session, printers: list[dict]) -> list[str]:
    """Close the alert of each printer that is back, or change it to what its print needs. Answers the closed ones."""
    from .alert_fixes import _state
    from .alert_inbox import now, resolve
    here, closed = {p.get("name"): p for p in printers}, []
    for a in db.scalars(select(Alert).where(Alert.kind == "printer_offline", Alert.state == "open")).all():
        s = a.subject or {}
        name, p = s.get("printer"), here.get(s.get("printer"))
        if not p:
            continue
        if not p.get("online"):
            if s.get("back"):
                a.subject = {**s, "back": None}
            continue
        fj, state = job_of(db, a), _state(p)
        if not fj or state == "printing" or fj.status == "completed":
            resolve(db, a.ref, f"{name} is back online" + (", and its print goes on" if fj and state == "printing" else ""))
            closed.append(name)
        elif s.get("lost"):
            continue
        elif not s.get("back"):
            a.subject = {**s, "back": now().isoformat()}
        elif now() - datetime.fromisoformat(s["back"]) >= SETTLE:
            _tell(db, name, s, state == "paused")
    return closed


def hub_was_off(db: Session, printers: list[dict]) -> list[str]:
    """Prints that ran when this hub stopped and don't run now it is back. Then the note is written anew."""
    from .alert_fixes import _state
    from .alert_inbox import now
    from .alerts import notify
    from .farm import _link
    note, here, found = setting(db, NOTE) or {}, {p.get("name"): p for p in printers}, []
    at = datetime.fromisoformat(note["at"]) if note.get("at") else None
    if at and now() - at > GAP:
        for j in note.get("jobs") or []:
            name, p = j["printer"], here.get(j["printer"])
            fj = db.scalar(select(FarmJob).where(FarmJob.external_id == str(j["job"])))
            if not p or not fj or fj.status == "completed" or (p.get("online") and _state(p) == "printing"):
                continue
            subject = {**j, "job_name": fj.name, "back": None, "lost": None}
            if p.get("online"):
                _tell(db, name, subject, _state(p) == "paused")
            else:
                notify(db, "printer_offline", f"{name} is offline since the hub was off", f"It was printing {fj.name or 'a job'}.",
                       link=_link(), ref=_ref(name), subject=subject)
            found.append(name)
    on = {n for n, p in here.items() if p.get("online") and _state(p) == "printing"}
    jobs = [{"printer": x.printer_name, "job": x.external_id} for x in
            db.scalars(select(FarmJob).where(FarmJob.status == "printing")) if x.printer_name in on]
    set_setting(db, NOTE, {"at": now().isoformat(), "jobs": jobs})
    return found


def print_again(db: Session, a: Alert, actor: str) -> str:
    """The same file back in the queue. Its plate check, when there is one, is answered with it."""
    from . import farm
    fj = job_of(db, a)
    if not fj or not fj.file_ref:
        raise ValueError("The farm's file for this print isn't known. Send it again from its model.")
    c = db.scalar(select(PlateCheck).where(PlateCheck.external_job_id == fj.external_id, PlateCheck.state == "waiting"))
    if c:
        farm.fail_check(db, c, actor, "other", note="The power went out", reprint=True, set_ready=True)
        if not c.reprint_job_id:
            raise ValueError(c.ready_error or "The farm didn't take it.")
        return fj.name or "the print"
    out = farm._client().submit_job(file_ref=fj.file_ref, quantity=1, job_name=fj.name, priority=fj.priority, again=fj.external_id)
    ids = (out or {}).get("job_ids") or (out or {}).get("jobs") or []
    if ids:
        farm.relink_reprint(db, fj, ids[0].get("id") if isinstance(ids[0], dict) else ids[0])
    return fj.name or "the print"
