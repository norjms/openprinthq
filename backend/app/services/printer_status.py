"""What is wrong with a printer right now, in words.

The farm keeps an alarm feed: what every printer is reporting at this moment, whatever brand it is. Printers also keep
showing the last code until their next job, long after the problem was dealt with, so the feed, not that code, decides.
annotate() turns it into what people should see:

- the words for each alarm (services/error_texts.py: the hub's own tables), never a bare code;
- one error: the newest of the worst that explain the printer's state. A paused printer shows whatever it reports, a
  failed or idle one what is serious, a printing one only what is fatal. The others are in `alerts`;
- never an error for a code someone hid as a nuisance (Settings, or Hide this error in the app), nor for a code its
  maker lists without any text (Bambu's internal ones), which the maker's own apps do not show either;
- a maintenance reminder ("Threaded rods need lubrication now") is not an error at all: it opens an Upkeep task once
  per printer and code, the printer reports idle with maintenance due, and marking the task done clears it (it does
  not reopen for 14 days even if the printer keeps saying it).

An engine without the feed (before 2026-11-07) falls back to its webhooks: a code is an error from alarm.raised until
alarm.cleared.

annotate() adds to each printer dict from the farm: error (a short title in words, or None), error_message (all of it),
error_detail, error_action, error_code (for looking it up), error_severity, error_since, reported_code (what hiding it
takes), error_hidden, alerts (every active alarm, worst and newest first), mx_due ([{code, message, task_id}]) and
last_result; state "failed"/"cancelled"/"error" becomes "idle" when nothing is active.
"""
import logging
import re
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..kv import set_setting, setting
from ..models import now
from . import error_texts

log = logging.getLogger("hub.printer_status")

REOPEN_AFTER = timedelta(days=14)
FORGET_AFTER = timedelta(days=7)       # an alarm the farm raised and never cleared is not news after this long
norm = error_texts.norm

# Bambu's own maintenance reminders, so they are recognised even before the texts are loaded.
BUILT_IN = {
    "0501040000030001": "Carbon rods need cleaning now.",
    "0501040000030002": "Threaded rods need lubrication now.",
}
MAINTENANCE_RE = re.compile(r"\bneeds? (?:\w+ )?(?:cleaning|lubrication|lubricating|maintenance|greasing)\b|"
                            r"\bneeds? to be (?:cleaned|lubricated|greased)\b|\bmaintenance is due\b", re.I)
LAST_JOB_STATES = {"failed", "cancelled", "canceled", "error", "stopped"}
PAUSED_STATES = {"pause", "paused", "attention"}
RANK = {"fatal": 0, "serious": 1, "warning": 2}


def describe(code, db: Session | None = None) -> str | None:
    """A code's text, or None when the hub has none for it."""
    if not norm(code):
        return None
    e = error_texts.explain(None, code, db=db)
    return e["message"] if e["known"] else BUILT_IN.get(norm(code))


def is_maintenance(code, text: str | None = None, db: Session | None = None) -> bool:
    if norm(code) in BUILT_IN:
        return True
    t = text if text is not None else describe(code, db)
    return bool(t and MAINTENANCE_RE.search(t))


# ---------------------------------------------------------------- active alarms (farm webhooks)

def _key(printer) -> str:
    return str(printer or "").strip().lower()


def alarm_raised(db: Session, printer: str, code, message: str | None):
    if not printer or not norm(code):
        return
    act = dict(setting(db, "active_alarms") or {})
    mine = dict(act.get(_key(printer)) or {})
    mine[norm(code)] = {"message": (message or "")[:300], "at": now().isoformat()}
    act[_key(printer)] = mine
    old = (now() - FORGET_AFTER).isoformat()
    act = {k: {c: x for c, x in v.items() if str(x.get("at") or "") > old} for k, v in act.items()}
    set_setting(db, "active_alarms", {k: v for k, v in act.items() if v})


def alarm_cleared(db: Session, printer: str, code=None):
    """The farm cleared an alarm: that code, or all of the printer's when the event names none."""
    if not printer:
        return
    act = dict(setting(db, "active_alarms") or {})
    if _key(printer) not in act:
        return
    if norm(code):
        mine = dict(act[_key(printer)])
        mine.pop(norm(code), None)
        act[_key(printer)] = mine
    else:
        act.pop(_key(printer))
    set_setting(db, "active_alarms", {k: v for k, v in act.items() if v})


def active(db: Session, printer: str) -> dict:
    old = (now() - FORGET_AFTER).isoformat()
    mine = (setting(db, "active_alarms") or {}).get(_key(printer)) or {}
    return {c: x for c, x in mine.items() if str(x.get("at") or "") > old}


# ---------------------------------------------------------------- hidden (nuisance) codes

def hidden(db: Session) -> dict:
    """{code: {printer (None for every printer), message, by, at}}."""
    return dict(setting(db, "hidden_printer_codes") or {})


def is_hidden(db: Session, printer: str, code) -> bool:
    h = hidden(db).get(norm(code))
    return bool(h) and (not h.get("printer") or _key(h["printer"]) == _key(printer))


def hide(db: Session, code, printer: str | None, by: str) -> dict:
    """Never show this code again: a code, or for a printer that sends none the error's title (reported_code)."""
    c = norm(code)
    if not c:
        raise ValueError("no code")
    h = hidden(db)
    h[c] = {"printer": printer or None, "message": describe(c, db) or (None if re.search(r"\d", c) else c.capitalize()), "by": by, "at": now().isoformat()}
    set_setting(db, "hidden_printer_codes", h)
    return h[c]


def unhide(db: Session, code) -> bool:
    h = hidden(db)
    gone = h.pop(norm(code), None) is not None
    set_setting(db, "hidden_printer_codes", h)
    return gone


def hidden_list(db: Session) -> list[dict]:
    return [{"code": c, **v} for c, v in sorted(hidden(db).items())]


# ---------------------------------------------------------------- maintenance reminders as Upkeep tasks

def _mx_task(db: Session, printer: str, code: str, message: str):
    """The open Upkeep task for this reminder (opened if needed), or None when one was done recently."""
    from ..models import MaintTask
    key = f"printer:{code}"[:80]
    rows = list(db.execute(select(MaintTask).where(MaintTask.printer_name == printer, MaintTask.alarm_code == key)
                           .order_by(MaintTask.id.desc()).limit(5)).scalars())
    for t in rows:
        if t.state == "open":
            return t
    if any(t.done_at and t.done_at > now() - REOPEN_AFTER for t in rows):
        return None
    t = MaintTask(printer_name=printer, title=f"{printer}: {message}"[:300], source="printer", alarm_code=key,
                  due_at=now(), created_by="printer")
    db.add(t)
    db.flush()
    return t


# ---------------------------------------------------------------- the view

def _family(p: dict) -> str | None:
    f = str(p.get("family") or "").lower()
    return f or None


def _reported(db: Session, p: dict) -> list[dict]:
    """What the printer reports now, as alarm rows: the farm's feed, or its codes that a webhook raised and none cleared."""
    rows = p.get("_alarms")
    if rows is not None:
        return list(rows)
    codes = p.get("_codes") or ([p["error"]] if p.get("error") else [])
    raised = active(db, str(p.get("name") or ""))
    return [{"source": _family(p), "code": c, "full_code": c, "severity": "serious", "message": raised[norm(c)].get("message"),
             "first_seen": raised[norm(c)].get("at")} for c in codes if norm(c) in raised]


def alerts_of(db: Session, p: dict) -> list[dict]:
    """The printer's active alarms in words, worst first and newest first within that. Fatal and serious count as one:
    what just happened says more about why a printer stopped than which of the two its maker called it."""
    out = []
    for r in _reported(db, p):
        e = error_texts.explain(r.get("source") or _family(p), r.get("full_code") or r.get("code"), r.get("message"),
                                p.get("_fault_model") or p.get("model"), db=db, printer=p.get("name"))
        if e["internal"]:
            continue
        sev = min((x for x in (r.get("severity"), e["severity"]) if x in RANK), key=RANK.get, default="serious")
        raw = norm(r.get("full_code") or r.get("code"))
        key = norm(e["code"]) or (raw if raw and raw not in error_texts.GENERIC else e["title"].upper()[:80])
        out.append({"title": e["title"], "detail": e["detail"], "action": e["action"], "message": e["message"],
                    "choices": e["choices"], "code": e["code"], "severity": sev, "since": r.get("first_seen"),
                    "alarm_id": r.get("id"), "seen": bool(r.get("acknowledged_at")), "key": key,
                    "_keys": {k for k in (key, norm(r.get("code")), norm(r.get("full_code"))) if k}})
    out.sort(key=lambda a: str(a["since"] or ""), reverse=True)
    out.sort(key=lambda a: RANK[a["severity"]] == 2)
    return out


def _counts(p: dict, a: dict) -> bool:
    """Whether an alarm is this printer's error, rather than something to know about: see the module's docstring."""
    st = str(p.get("state") or "").strip().lower()
    if st in PAUSED_STATES:
        return True
    return a["severity"] == "fatal" or (a["severity"] == "serious" and not p.get("busy"))


def _maintenance(db: Session, name: str, code: str, msg: str | None) -> tuple[list[dict], bool]:
    try:
        t = _mx_task(db, name, code, msg or "maintenance due")
    except Exception as e:  # noqa: BLE001
        log.info("maintenance task for %s: %s", name, e)
        return [], False
    if t is None:
        return [], False
    return [{"code": code, "message": msg or "Maintenance due", "task_id": t.id}], t.id is not None and t.created_by == "printer"


def annotate(db: Session, printers: list[dict] | None) -> list[dict] | None:
    if printers is None:
        return None
    out, opened = [], False
    for x in printers:
        p = dict(x)
        name = str(p.get("name") or "")
        alerts = alerts_of(db, p)
        codes = [norm(c) for c in p.get("_codes") or [p.get("error")] if norm(c)]
        for k in ("_alarms", "_codes", "_fault_model"):
            p.pop(k, None)
        p.update(error=None, error_message=None, error_detail=None, error_action=None, error_code=None, error_severity=None,
                 error_since=None, reported_code=codes[0] if codes else None, error_hidden=False, alerts=[], mx_due=[],
                 last_result=None)
        due = {c: BUILT_IN[c] for c in codes if c in BUILT_IN}
        shown = []
        for a in alerts:
            keys = a.pop("_keys")
            if is_maintenance(a["key"], a["message"]):
                due[a["key"]] = BUILT_IN.get(a["key"]) or a["message"]
            elif any(is_hidden(db, name, k) for k in keys):
                p["error_hidden"] = True
            else:
                shown.append(a)
        for code, msg in due.items():
            rows, made = _maintenance(db, name, code, msg)
            p["mx_due"] += rows
            opened = opened or made
        top = next((a for a in shown if _counts(p, a)), None)
        if top:
            p.update(error=top["title"], error_message=top["message"], error_detail=top["detail"], error_action=top["action"],
                     error_code=top["code"], error_severity=top["severity"], error_since=top["since"], reported_code=top["key"])
        p["alerts"] = shown
        st = str(p.get("state") or "").strip().lower()
        if not p["error"] and not p.get("busy") and st in LAST_JOB_STATES:
            p.update(last_result=st, state="idle")
        out.append(p)
    if opened and db is not None:
        try:
            db.commit()
        except Exception:  # noqa: BLE001
            db.rollback()
    return out
