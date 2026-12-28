"""What is done by hand between the last print of an order and shipping it: check the prints, clean them, pack.

The team names the steps itself, in order (setting order_steps: [{"id", "name"}]). None named: orders have no steps.
Who did a step and when stands on the order (Order.steps: {step id: {"by", "at"}}), and so does what is wrong with it
(Order.problem). Neither stops an order from shipping: the page asks once more, since a parcel may be gone already.
"""
import secrets
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from ..kv import set_setting, setting
from ..models import Order

KEY = "order_steps"
MOST = 8
OPEN = ("processing", "on-hold", "pending")


def named(db: Session) -> list[dict]:
    return [s for s in setting(db, KEY, []) or [] if s.get("id") and s.get("name")]


def name_them(db: Session, steps: list[dict]) -> list[dict]:
    """The team's steps from now on. A step keeps its id when it is renamed or moved, so orders keep what was done."""
    known, out, seen = {s["id"] for s in named(db)}, [], set()
    for s in steps:
        name = " ".join((s.get("name") or "").split())[:60]
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        sid = s.get("id")
        if sid not in known or sid in {x["id"] for x in out}:
            sid = secrets.token_hex(4)
        out.append({"id": sid, "name": name})
    set_setting(db, KEY, out[:MOST])
    return out[:MOST]


def on(steps: list[dict], o: Order) -> list[dict]:
    """The steps as this order stands. An order that is finished shows only the ones that were done."""
    done = o.steps or {}
    return [{**s, "done": s["id"] in done, "by": (done.get(s["id"]) or {}).get("by"), "at": (done.get(s["id"]) or {}).get("at")}
            for s in steps if o.status in OPEN or s["id"] in done]


def left(db: Session, o: Order) -> list[str]:
    return [s["name"] for s in on(named(db), o) if not s["done"]]


def mark(db: Session, o: Order, step_id: str, done: bool, who: str) -> str | None:
    """Notes a step as done, or takes that back. Answers its name, or None when the team has no such step."""
    name = next((s["name"] for s in named(db) if s["id"] == step_id), None)
    if name is None:
        return None
    now = dict(o.steps or {})
    if done:
        now.setdefault(step_id, {"by": who, "at": datetime.now(timezone.utc).isoformat()})
    else:
        now.pop(step_id, None)
    o.steps = now
    return name
