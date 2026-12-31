"""Farm alerts: the phone app is the normal way (push, end to end encrypted: services/push.py). Email, ntfy, Telegram
and Slack are other ways. Event rules and quiet hours.

Channel credentials live in the team's "Other ways to get alerts" connection (encrypted). Which events go to which channel,
and the quiet hours, are the team setting `alert_rules`. During quiet hours only urgent events go out (or none,
or everything, per `quiet_mode`); one of `MORNING` waits for their end instead of being dropped. Sending happens in the `alerts.send` job so a slow channel never holds up a
webhook or a plate check.
"""
import logging
from datetime import datetime, time as dtime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx

from ..config import settings
from ..jobs import enqueue, event
from ..kv import setting
from . import safe_fetch

log = logging.getLogger("hub.alerts")

CHANNELS = ("push", "email", "ntfy", "telegram", "slack")
# event: (label, urgent)
EVENTS = {
    "print_done": ("Print finished, plate waiting", False),
    "print_failed": ("Print failed", True),
    "failure_detected": ("Camera saw a failure", True),
    "alarm": ("Printer alarm", True),
    "printer_offline": ("Printer went offline", False),
    "door_open": ("Door open during a print that needs it shut", False),
    "waiting_filament": ("Job waiting for filament", False),
    "filament_low": ("Filament running low in a printer", False),
    "spool_missing": ("Printing from a slot without a spool", False),
    "filament_short": ("Not enough filament for the queue", False),
    "waiting_ready": ("Job waiting for a printer to be ready (plate to clear)", False),
    "order_printed": ("Order fully printed", False),
    "order_problem": ("Order couldn't go to the farm", True),
    "order_late": ("Order may miss its ship date", False),
    "maintenance_due": ("Maintenance due", False),
    "sensor_alert": ("Sensor past its limit", False),
    "quote_ordered": ("Custom print ordered, needs review", False),
    "print_started": ("Print started", False),
    "print_paused": ("Print paused", False),
    "order_new": ("New paid order", False),
    "order_shipped": ("Order shipped", False),
    "order_cancelled": ("Order canceled or refunded", False),
    "update_ready": ("An update is ready to install", False),
    "backup_failed": ("The nightly backup failed", False),
}
# Updates rather than problems: only to the phone app by default.
APP_ONLY = ("print_started", "print_paused", "order_new", "order_shipped", "order_cancelled", "update_ready")
# Said once, in the night, and worth reading in the morning: sent when quiet hours end if it is still open then.
MORNING = ("backup_failed",)
MAILED = ("order_problem", "backup_failed")     # by email too, like the urgent ones
PHONE = ["ntfy", "telegram", "slack"]
DEFAULT_RULES = {
    "events": {k: ["push"] + ([] if k in APP_ONLY else PHONE + (["email"] if urgent or k in MAILED else []))
               for k, (_, urgent) in EVENTS.items()},
    "quiet_start": "22:00", "quiet_end": "07:00", "timezone": "America/Chicago",
    "quiet_mode": "urgent",       # urgent: only urgent events; none: nothing; off: no quiet hours
}


def rules(db) -> dict:
    r = dict(DEFAULT_RULES)
    saved = setting(db, "alert_rules") or {}
    r.update({k: v for k, v in saved.items() if k in DEFAULT_RULES and k != "events"})
    # Quiet hours are the hours of where the farm stands: the hub's own time zone, unless one was picked for them.
    if not saved.get("timezone") and setting(db, "timezone"):
        r["timezone"] = setting(db, "timezone")
    ev = {k: list(v) for k, v in DEFAULT_RULES["events"].items()}
    known = saved.get("channels_known") or []
    for k, v in (saved.get("events") or {}).items():
        if k in EVENTS:
            ev[k] = [c for c in v if c in CHANNELS]
            if "push" not in known and "push" not in ev[k]:     # saved before the app channel existed: on
                ev[k].insert(0, "push")
    r["events"] = ev
    return r


def clean_rules(body: dict) -> dict:
    out = {}
    for k in ("quiet_start", "quiet_end"):
        if k in body:
            v = str(body[k] or "").strip()
            try:
                dtime.fromisoformat(v)
            except ValueError:
                raise ValueError(f"{k.replace('_', ' ')} must look like 22:00")
            out[k] = v[:5]
    if "timezone" in body:
        try:
            ZoneInfo(body["timezone"])
        except Exception:  # noqa: BLE001
            raise ValueError("unknown time zone")
        out["timezone"] = body["timezone"]
    if "quiet_mode" in body:
        if body["quiet_mode"] not in ("urgent", "none", "off"):
            raise ValueError("quiet mode is urgent, none or off")
        out["quiet_mode"] = body["quiet_mode"]
    if "events" in body:
        out["events"] = {k: [c for c in (v or []) if c in CHANNELS] for k, v in (body["events"] or {}).items() if k in EVENTS}
        out["channels_known"] = list(CHANNELS)
    return out


def quiet_now(r: dict, at: datetime | None = None) -> bool:
    if r.get("quiet_mode") == "off":
        return False
    tz = ZoneInfo(r.get("timezone") or "UTC")
    t = (at or datetime.now(timezone.utc)).astimezone(tz).time()
    a, b = dtime.fromisoformat(r["quiet_start"]), dtime.fromisoformat(r["quiet_end"])
    return (a <= t < b) if a < b else (t >= a or t < b)


def quiet_left(r: dict, at: datetime | None = None) -> int:
    """Seconds until quiet hours end."""
    now = (at or datetime.now(timezone.utc)).astimezone(ZoneInfo(r.get("timezone") or "UTC"))
    end = datetime.combine(now.date(), dtime.fromisoformat(r["quiet_end"]), now.tzinfo)
    if end <= now:
        end = datetime.combine(now.date() + timedelta(days=1), end.time(), now.tzinfo)
    return int((end.astimezone(timezone.utc) - now.astimezone(timezone.utc)).total_seconds())


def _conn():
    from .connections import get
    return get("alerts", required=False) or {}


def configured() -> list[str]:
    c = _conn()
    # The app channel is always there: services/push.py sends to whoever turned it on, or emails them instead.
    out = ["push"] + (["email"] if settings().smtp_host else [])
    if c.get("ntfy_url"):
        out.append("ntfy")
    if c.get("telegram_bot_token") and c.get("telegram_chat_id"):
        out.append("telegram")
    if c.get("slack_webhook_url"):
        out.append("slack")
    return out


def notify(db, kind: str, title: str, message: str, link: str | None = None, photo: str | None = None,
           ref: str | None = None, subject: dict | None = None) -> list[str]:
    """Record an alert in the inbox (services/alert_inbox.py) and queue it to its channels. Answers the channels it
    will go to (empty: muted, quiet hours or nothing configured); the inbox gets it either way."""
    if kind not in EVENTS:
        raise ValueError(kind)
    from . import alert_inbox
    rec = alert_inbox.record(db, kind, title, message, link, ref, subject, EVENTS[kind][1])
    link = settings().public_url.rstrip("/") + f"/alerts/{rec.id}"
    r = rules(db)
    chans = [c for c in r["events"].get(kind, []) if c in configured()]
    urgent = EVENTS[kind][1]
    wait = 0
    if chans and kind in MORNING and quiet_now(r):
        wait = quiet_left(r)
        event(db, "farm", f"Quiet hours, sent when they end: {title}")
    elif chans and quiet_now(r) and (r["quiet_mode"] == "none" or (r["quiet_mode"] == "urgent" and not urgent)):
        event(db, "farm", f"Quiet hours, not sent: {title}")
        return []
    if not chans:
        return []
    enqueue(db, "alerts.send", ref=ref, payload={"kind": kind, "title": title, "message": message, "link": link,
                                                 "photo": photo, "channels": chans, "urgent": urgent, "ref": ref,
                                                 "alert_id": rec.id, "printer": (subject or {}).get("printer"),
                                                 "job_name": (subject or {}).get("job_name")},
            delay=wait, max_attempts=2)
    return chans


def photo_path(name: str | None) -> Path | None:
    if not name:
        return None
    p = Path(settings().data_dir) / "farm" / Path(name).name
    return p if p.exists() else None


def over(db, p: dict) -> bool:
    """Whether an alert that waited for the end of quiet hours was closed meanwhile, so nobody needs it now."""
    if p.get("kind") not in MORNING:
        return False
    from ..models import Alert
    a = db.get(Alert, p["alert_id"]) if p.get("alert_id") else None
    return a is not None and a.state != "open"


def mail_to(db, kind: str | None) -> list[str]:
    """The hub's alert list, without the people who turned this kind of alert off for themselves (What I get)."""
    from .alert_inbox import wants
    from .push import members
    from .teams import alert_recipients
    off = {u.email.lower() for u in members(db) if u.email and kind and kind != "test" and not wants(u, kind)}
    return [x for x in alert_recipients(db) if x.lower() not in off]


def deliver(db, p: dict) -> dict:
    if over(db, p):
        return {}
    to = mail_to(db, p.get("kind")) if "email" in (p.get("channels") or []) and settings().smtp_host else []
    c = _conn()
    title, msg, link = p.get("title") or "", p.get("message") or "", p.get("link")
    pic = photo_path(p.get("photo"))
    data = pic.read_bytes() if pic else None
    out = {}
    for ch in p.get("channels") or []:
        try:
            if ch == "push":
                from .push import deliver as push_deliver
                out[ch] = push_deliver(db, p, mailed=to)
                continue
            if ch == "email":
                from ..tasks import send_mail
                if not settings().smtp_host:
                    raise RuntimeError("no mail server is set up")
                if not to:         # everyone on the list turned this kind off
                    continue
                from . import emails
                mail = emails.farm_alert(title, msg, link, settings().public_url)
                send_mail(mail.subject, mail.text(), db=db, to=to, html=mail.html())
            elif ch == "ntfy":
                _ntfy(c, title, msg, link, data, p.get("urgent"))
            elif ch == "telegram":
                _telegram(c, title, msg, link, data)
            elif ch == "slack":
                _slack(c, title, msg, link)
            out[ch] = "sent"
        except Exception as e:  # noqa: BLE001
            out[ch] = f"failed: {str(e)[:200]}"
            log.warning("alert via %s failed: %s", ch, e)
    bad = {k: v for k, v in out.items() if v != "sent" and k != "push" or (k == "push" and v.startswith("failed"))}
    if bad:
        event(db, "farm", f"Alert '{title}' not delivered: {bad}", level="warn")
    return out


def _ntfy(c, title, msg, link, data, urgent):
    h = {"Title": _ascii(title), "Priority": "high" if urgent else "default", "Tags": "printer"}
    if c.get("ntfy_token"):
        h["Authorization"] = f"Bearer {c['ntfy_token']}"
    if link:
        h["Click"] = link
    url = c["ntfy_url"]
    if data:
        h["Filename"] = "photo.jpg"
        h["Message"] = _ascii(msg)
        r = safe_fetch.send("PUT", url, inside=True, content=data, headers=h)     # one's own ntfy may be at home
    else:
        r = safe_fetch.send("POST", url, inside=True, content=msg.encode(), headers=h)
    r.raise_for_status()


def _ascii(s: str) -> str:
    return (s or "").encode("ascii", "replace").decode()[:900]


def _telegram(c, title, msg, link, data):
    base = f"https://api.telegram.org/bot{c['telegram_bot_token']}"
    text = f"{title}\n{msg}" + (f"\n{link}" if link else "")
    if data:
        r = httpx.post(f"{base}/sendPhoto", data={"chat_id": c["telegram_chat_id"], "caption": text[:1000]},
                       files={"photo": ("photo.jpg", data, "image/jpeg")}, timeout=30)
    else:
        r = httpx.post(f"{base}/sendMessage", json={"chat_id": c["telegram_chat_id"], "text": text[:4000]}, timeout=30)
    r.raise_for_status()


def _slack(c, title, msg, link):
    text = f"*{title}*\n{msg}" + (f"\n<{link}|Open in OpenPrintHQ>" if link else "")
    r = safe_fetch.send("POST", c["slack_webhook_url"], json={"text": text})
    r.raise_for_status()


NAMES = {"push": "Phone app", "email": "Email", "ntfy": "ntfy", "telegram": "Telegram", "slack": "Slack"}


def send_test(only: list[str] | None = None, user_id: int | None = None) -> tuple[bool, str]:
    """A test through every way that is set up (or those in `only`), and to the phones of who asked. Says how each went."""
    from ..db import SessionLocal
    from ..models import User
    chans = [c for c in configured() if c != "push" and (only is None or c in only)]
    db = SessionLocal()
    try:
        out = deliver(db, {"kind": "test", "title": "OpenPrintHQ test alert", "message": "Farm alerts reach this channel.",
                           "channels": chans, "link": settings().public_url.rstrip("/") + "/farm"}) if chans else {}
        if "email" in chans and "email" not in out:
            out["email"] = "failed: nobody is on the alert list"
        from . import push
        me = db.get(User, user_id) if user_id and only is None else None
        if me is not None and push.phones(db, me):
            try:
                out["push"] = push.test(db, me)
            except Exception as e:  # noqa: BLE001
                out["push"] = f"failed: {str(e)[:200]}"
        db.commit()
    finally:
        db.close()
    if not out:
        return False, "No way is set up yet: turn notifications on in the phone app, or add email, ntfy, Telegram or Slack."
    bad = {k for k, v in out.items() if v != "sent" and (k != "push" or "failed" in v)}
    return not bad, ", ".join(f"{NAMES[k]}: {v}" for k, v in out.items())
