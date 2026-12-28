"""A paused print: why it stands still, and the steps that let it go on.

A Bambu Lab printer names the buttons its own window would show for an error, and each has a command of its own: a failed
filament feed is tried again by the AMS, a wrong plate is ignored, a door is closed and the print resumed. OrcaSlicer's
error window works that way, and so does this. A pause without such an error is resumed the plain way.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import FarmJob
from . import error_texts

# The printer's buttons that let the print go on, the best one first, in words that say what they do. What each sends is
# the engine's (hms/execute-action). Its other buttons stop the print, open a window or only close the message.
STEPS = {
    "RETRY_FILAMENT_EXTRUDED": "No filament came out: try again", "FILAMENT_EXTRUDED": "Filament came out: go on",
    "RETRY_PROBLEM_SOLVED": "Try again", "CONTINUE": "Try again and go on",
    "FILAMENT_LOAD_RESUME": "Filament is loaded: resume", "PROBLEM_SOLVED_RESUME": "It's fixed: resume",
    "RESUME_PRINTING_PROBELM_SOLVED": "It's fixed: resume", "RESUME_PRINTING": "Resume",
    "RESUME_PRINTING_DEFECTS": "Resume, a defect is fine", "PROCEED": "Go on", "IGNORE_RESUME": "Ignore it and resume",
    "IGNORE_NO_REMINDER_NEXT_TIME": "Ignore it, and don't warn again",
}
PLAIN = {"action": "resume", "error": None, "label": "Resume"}
OLD = timedelta(hours=12)      # an alert from before this has nothing to do with a print nobody knows the start of


def _aware(v) -> datetime | None:
    if isinstance(v, str):
        try:
            v = datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError:
            return None
    return v if v is None or v.tzinfo else v.replace(tzinfo=timezone.utc)


def is_paused(status: dict) -> bool:
    return bool(status.get("connected", True)) and "pause" in str(status.get("state") or "").lower()


def steps(status: dict) -> list[dict]:
    """What lets a paused print go on: the printer's own choices for the errors it shows now, else a plain resume."""
    out, seen = [], set()
    for e in status.get("hms_errors") or []:
        code, offered = str(e.get("full_code") or ""), e.get("actions") or []
        for action in (a for a in STEPS if a in offered):
            if len(code) in (8, 16) and STEPS[action] not in seen:
                seen.add(STEPS[action])
                out.append({"action": action, "error": code, "label": STEPS[action]})
    return out or [dict(PLAIN)]


def _word(e: dict, **kw) -> dict:
    return {"title": e["title"], "more": " ".join(x for x in (e["detail"], e["action"]) if x), "code": e["code"], **kw}


def _quiet(row: dict) -> bool:
    """Whether the farm keeps this alert off its list by itself although the printer reports it: it stops no print, so it
    is not why one is paused. The farm names such an alert by its full code, and shows it when nothing else says why."""
    return bool(row.get("clears_itself") and row.get("dismissed_at") and row.get("dismissed_by") == "Cleared by itself"
                and row.get("auto_clear_code") and row.get("auto_clear_code") == row.get("full_code"))


def why(db: Session, name: str, status: dict, rows: list[dict], model: str | None = None) -> list[dict]:
    """The errors behind the pause: what the printer shows now, or what somebody cleared from the list during this print."""
    now_ = []
    quiet = {r["full_code"] for r in rows if _quiet(r)}
    rows = [r for r in rows if not _quiet(r)]
    for x in status.get("hms_errors") or []:
        if x.get("full_code") in quiet:
            continue
        e = error_texts.explain("bambu", x.get("full_code"), x.get("description"), model, db=db, printer=name)
        if not e["internal"]:
            now_.append((not x.get("actions"), _word(e, cleared=False)))      # the one with buttons is the one that paused it
    if now_:
        return [w for _, w in sorted(now_, key=lambda t: t[0])]
    fj = db.scalar(select(FarmJob).where(FarmJob.printer_name == name, FarmJob.status.in_(("printing", "paused")))
                   .order_by(FarmJob.id.desc()))
    since = (_aware(fj.started_at) if fj else None) or datetime.now(timezone.utc) - OLD
    mine = [r for r in rows if (r.get("active") or r.get("dismissed_at")) and r.get("severity") != "warning"
            and (_aware(r.get("last_seen") or r.get("first_seen")) or since) >= since]
    out = []
    for r in sorted(mine, key=lambda r: str(r.get("dismissed_at") or r.get("last_seen") or ""), reverse=True):
        e = error_texts.alarm(r, db)
        if not e["internal"]:
            out.append(_word({**e, "code": e["error_code"]}, cleared=bool(r.get("dismissed_at"))))
    return out[:2]


def look(db: Session, c, name: str) -> dict:
    """{paused, why, steps} for one printer, as it is now."""
    status = c.status_of(name)
    if not is_paused(status):
        return {"paused": False, "why": [], "steps": []}
    try:
        rows = c.alarms(state="all", printer=name, limit=30)
    except Exception:  # noqa: BLE001 - a farm without the feed: what the printer shows now is all there is
        rows = []
    return {"paused": True, "why": why(db, name, status, rows, (rows[0].get("fault_model") if rows else None)), "steps": steps(status)}


def go_on(c, name: str, action: str | None = None, error: str | None = None) -> str:
    """Let a paused print go on with one of steps() (the first when none is named); answers what was done. ValueError
    when it isn't paused any more, or the printer no longer offers that."""
    status = c.status_of(name)
    if not is_paused(status):
        raise ValueError(f"{name} isn't paused any more")
    offered = steps(status)
    s = offered[0] if not action else next((x for x in offered if x["action"] == action and x["error"] == error), None)
    if s is None:
        raise ValueError(f"What {name} reports has changed. Look at it again")
    if s["error"] is None:
        c.command(name, "resume")
    else:
        job = next((x.get("job_id") for x in status.get("hms_errors") or [] if x.get("full_code") == s["error"]), None)
        c.error_step(name, s["error"], s["action"], job)
    return s["label"]
