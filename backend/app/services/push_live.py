"""The live print status on a phone's lock screen and home screen: which printers are printing, for phones that asked.

While the phone's screen is on, the app asks the hub itself. A phone with its screen off, or with the app closed, does
not know that a print started, so the hub tells it: one sealed message (services/push.py) when a printer starts,
pauses, goes on, stops or finishes, never for each percent. The phone draws the status from it and takes it away when
nothing prints.

These are not alerts. They make no sound, go to nobody's email, follow no quiet hours and leave nothing in the inbox,
and only a phone whose app turned them on gets them (PushDevice.live). They hold the printers that person may see.

An iPhone gets the same message for its Live Activity (_iphone). It can't ask the hub while it is locked, so it also hears
of an end that moved by more than five minutes.

In a car the iPhone shows its Live Activity on the car's screen, and no other notification of ours: Apple lets only apps for
driving show those. So while an iPhone is in a car it hands an alert that reached it back to its hub (car), which sends it
again with the Live Activity.
"""
import hashlib
import json
import logging
import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import PushDevice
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


def message(rows: list[dict], news: dict | None = None) -> dict:
    """What a phone gets. A farm too big for one message loses names of prints first, then the last printers. `news`: an alert
    for the car's screen."""
    rows = [dict(r) for r in rows]
    m = {"k": "live", "ts": int(time.time()), "total": len(rows), "p": rows, **({"c": news} if news else {})}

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


# An iPhone draws the status itself, as a Live Activity. Apple starts, changes and ends one by push, each with an address of
# its own, and takes it off the lock screen after eight hours.
LIFE = 7.5 * 3600
DRIFT = 300                # the phone's own bar and clock run on; it hears of an end that moved by more than this


def addresses(d: PushDevice, on: bool, start: str | None, update: str | None):
    """What an iPhone says about its Live Activity: `start` begins one, `update` is the one on its lock screen, "" when the
    person took it away or it ended there."""
    if not on or not d.live:
        d.live_sent = d.live_told = None
    d.live = on
    if start is not None:
        d.live_start = start or None
    if update:
        if update != d.live_update:
            d.live_sent = None       # what it shows came with the phone, so tell it what is so now
        d.live_told = d.live_told or {"at": time.time(), "p": {}}
    if update is not None:
        d.live_update = update or None


# An alert on the car's screen. It stays this long, then the prints take their place again.
SHOWN = 45


def car(db: Session, d: PushDevice, text: str, bad: bool, sound: str | None = None, printers: list[dict] | None = None) -> str:
    """Shows an alert on the screen of the car this iPhone is in: "sent", or why not. The words are the phone's own, which it
    just had from this hub. Apple and the relay see a fixed line; `sound` is the opaque name of a sound on the phone."""
    url = push.relay_url(db)
    if push.mode(db) != "on" or not url or d.platform != "apns" or not d.live:
        return "the live status is off on this phone"
    if not push.relay_can(url, "car"):
        return "the relay is older than this"
    token = d.live_update or d.live_start
    if not token:
        return "this phone has not said yet where its live status is"
    if printers is None:
        try:
            printers = _farm(db)
        except Exception as e:  # noqa: BLE001 - the alert may be that the farm is away
            log.info("an alert for a car without the prints: %s", e)
            printers = []
    rows, now = _visible(db, d, printers), time.time()
    told = d.live_told or {}
    live = {"event": "update" if d.live_update else "start", "stale_at": _stale(rows), "alert": True, "sound": sound}
    res = push.send_one(url, d, push.seal(d.public_key, message(rows, {"t": text, "bad": bad})), True, None, token=token, live=live)
    if res == "gone":
        if d.live_update:
            d.live_update = None
        else:
            d.live_start = None
    elif res == "sent":
        d.live_told = {"at": told.get("at") or now, "p": _prints(rows), "car": now}
        d.live_sent, d.last_sent_at, d.last_error = _signature(rows), push.now(), None
    else:
        d.last_error = res[:200]
    return res


def _stale(rows: list[dict]) -> int:
    return max([*(r["e"] for r in rows if r.get("e")), int(time.time())]) + 1800


def _prints(rows: list[dict]) -> dict:
    return {r["n"]: [hashlib.sha256(str(r.get("j") or "").encode()).hexdigest()[:12], r.get("e")] for r in rows}


def _moved(was: dict, rows: list[dict]) -> bool:
    now_ = _prints(rows)
    return any(n in was and e and was[n][1] and abs(e - was[n][1]) > DRIFT for n, (_, e) in now_.items())


def _iphone(url: str, d: PushDevice, rows: list[dict]) -> str | None:
    """One round for an iPhone: "sent", "gone", "failed: ...", or None when it knows already."""
    told, sig, m = d.live_told or {}, _signature(rows), message(rows)
    if told and time.time() - told.get("at", 0) > LIFE:
        told = {}            # Apple has ended it, or is about to: begin again
        if d.live_update:
            push.send_one(url, d, push.seal(d.public_key, message([])), True, None, token=d.live_update,
                          live={"event": "end", "dismiss_at": int(time.time())})
            d.live_update = None
    was = told.get("p") or {}
    stale = {"stale_at": _stale(rows)}
    news = told.get("car")
    if news and time.time() - news < SHOWN:
        return None          # an alert is on the car's screen
    if d.live_update:
        if sig == d.live_sent and not _moved(was, rows) and not news:
            return None
        live = {"event": "update", **stale} if rows else {"event": "end", "dismiss_at": int(time.time())}
        res = push.send_one(url, d, push.seal(d.public_key, m), sig != d.live_sent, None, token=d.live_update, live=live)
        if res == "gone" or (res == "sent" and not rows):
            d.live_update = None
            d.live_told = {**told, "p": _prints(rows)} if rows else None
            d.live_sent = sig
            return "sent" if res == "sent" else None
    else:
        # A person who took it away gets it back with the next print, not with the next message.
        new = [n for n, (job, _) in _prints(rows).items() if n not in was or was[n][0] != job]
        if news:             # the one that the alert started has not said where it is, or was taken away
            d.live_told = {k: v for k, v in told.items() if k != "car"}
        if not d.live_start or not new:
            if not rows:
                d.live_told = None
            return None
        res = push.send_one(url, d, push.seal(d.public_key, m), True, None, token=d.live_start, live={"event": "start", **stale})
        if res == "gone":
            d.live_start = None
            return None
        told = {"at": time.time()}
    if res == "sent":
        d.live_told, d.live_sent = {"at": told.get("at") or time.time(), "p": _prints(rows)}, sig
    return res


def wanted(db: Session) -> bool:
    return db.execute(select(PushDevice.id).where(PushDevice.live.is_(True)).limit(1)).scalar() is not None


def _farm(db: Session) -> list[dict]:
    from ..clients import farm
    return printer_status.annotate(db, (farm().printers() or {}).get("printers") or [])


def _visible(db: Session, d: PushDevice, printers: list[dict]) -> list[dict]:
    from ..routers.mobile import _job_label
    return status(printer_access.visible(db, {"user_id": d.user_id, "team_id": require_team(db)}, printers), _job_label)


def send(db: Session, printers: list[dict] | None = None) -> dict:
    """Tells every phone with the live status on what changed since it was last told."""
    url = push.relay_url(db)
    if push.mode(db) != "on" or not url or not wanted(db):
        return {"skipped": "no phone shows the live status"}
    if printers is None:
        printers = _farm(db)
    people = {u.id: u for u in push.members(db)}
    sent = failed = 0
    for d in db.execute(select(PushDevice).where(PushDevice.live.is_(True))).scalars().all():
        if not push.connected(db, d) or push.choice(people.get(d.user_id)) != "on":
            continue
        rows = _visible(db, d, printers)
        if d.platform == "apns":
            if not push.relay_can(url, "live"):
                continue
            try:
                res = _iphone(url, d, rows)
            except Exception as e:  # noqa: BLE001
                res = f"failed: {type(e).__name__}"
            if res == "sent":
                sent += 1
                d.last_sent_at, d.last_error = push.now(), None
            elif res:
                failed += 1
                d.last_error = res[:200]
            continue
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
