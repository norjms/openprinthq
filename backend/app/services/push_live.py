"""The live print status on a phone's lock screen and home screen: which printers are printing, for phones that asked.

While the phone's screen is on, the app asks the hub itself. A phone with its screen off, or with the app closed, does
not know that a print started, so the hub tells it: one sealed message (services/push.py) when a printer starts,
pauses, goes on, stops or finishes, never for each percent. The phone draws the status from it and takes it away when
nothing prints.

These are not alerts. They make no sound, go to nobody's email, follow no quiet hours and leave nothing in the inbox,
and only a phone whose app turned them on gets them (PushDevice.live). They hold the printers that person may see.
"""
import hashlib
import json
import logging
import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import ApiKey, PushDevice
from ..tenant import require_team
from . import printer_access, printer_status, push

log = logging.getLogger("hub.push_live")
REF = "push-live"          # one message replaces the one before it that the phone has not had yet
NAME, JOB = 40, 60         # what is kept of a printer's and a print's name, so that a farm fits one message


def _percent(x: dict) -> int:
    """By layers when the printer counts them, as the app does, so its pages and the lock screen say the same."""
    layer, total, v = x.get("layer"), x.get("total_layers"), x.get("progress")
    if isinstance(layer, (int, float)) and isinstance(total, (int, float)) and total > 0:
        v = 100 * layer / total
    return round(min(100.0, max(0.0, v))) if isinstance(v, (int, float)) else 0


def status(printers: list[dict], label) -> list[dict]:
    """The printers with a print on them, soonest finished first: n name, s printing|paused|problem, p percent,
    e when it ends (seconds since 1970), j the print's name, w what is wrong in words."""
    out = []
    for x in printers:
        if not x.get("busy") or x.get("online") is False:
            continue
        paused = str(x.get("state") or "").strip().lower() in printer_status.PAUSED_STATES
        row = {"n": str(x.get("name") or "")[:NAME], "s": "problem" if x.get("error") else "paused" if paused else "printing",
               "p": _percent(x)}
        eta = x.get("eta_minutes")
        if isinstance(eta, (int, float)) and not paused:
            row["e"] = int(time.time() + eta * 60)
        if job := label(x):
            row["j"] = str(job)[:JOB]
        if x.get("error"):
            row["w"] = str(x["error"])[:80]
        out.append(row)
    return sorted(out, key=lambda r: (r["s"] == "printing", r.get("e") or 0))


def message(rows: list[dict]) -> dict:
    """What a phone gets. A farm too big for one message loses names of prints first, then the last printers."""
    rows = [dict(r) for r in rows]
    m = {"k": "live", "ts": int(time.time()), "total": len(rows), "p": rows}

    def fits():
        return len(json.dumps(m, separators=(",", ":")).encode()) <= push.MAX_PLAIN
    for r in reversed(rows):
        if fits():
            break
        r.pop("j", None)
        r.pop("w", None)
    while not fits():
        rows.pop()
    return m


def _signature(rows: list[dict]) -> str:
    """What makes a new message worth sending: which printers print, what, and whether they stand still."""
    return hashlib.sha256(json.dumps([[r["n"], r["s"], r.get("j")] for r in sorted(rows, key=lambda r: r["n"])]).encode()).hexdigest()[:40]


def wanted(db: Session) -> bool:
    return db.execute(select(PushDevice.id).where(PushDevice.live.is_(True)).limit(1)).scalar() is not None


def send(db: Session, printers: list[dict] | None = None) -> dict:
    """Tells every phone with the live status on what changed since it was last told."""
    url = push.relay_url(db)
    if push.mode(db) != "on" or not url or not wanted(db):
        return {"skipped": "no phone shows the live status"}
    if printers is None:
        from ..clients import farm
        printers = printer_status.annotate(db, (farm().printers() or {}).get("printers") or [])
    from ..routers.mobile import _job_label
    team = require_team(db)
    people = {u.id: u for u in push._members(db)}
    sent = failed = 0
    for d in db.execute(select(PushDevice).where(PushDevice.live.is_(True))).scalars().all():
        key = db.get(ApiKey, d.api_key_id) if d.api_key_id else None
        if push.choice(people.get(d.user_id)) != "on" or (key is not None and key.revoked):
            continue
        rows = status(printer_access.visible(db, {"user_id": d.user_id, "team_id": team}, printers), _job_label)
        sig = _signature(rows)
        if sig == d.live_sent or (d.live_sent is None and not rows):
            continue
        try:
            res = push.send_one(url, d, push.seal(d.public_key, message(rows)), True, REF)
        except Exception as e:  # noqa: BLE001
            res = f"failed: {type(e).__name__}"
        if res == "sent":
            sent += 1
            d.live_sent, d.last_sent_at, d.last_error = sig, push.now(), None
        elif res == "gone":
            db.delete(d)
        else:                      # the next run tries again
            failed += 1
            d.last_error = res[:200]
    return {"sent": sent, "failed": failed}
