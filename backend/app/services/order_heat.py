"""What sells, and when: the units ordered per tag, category or color, over the days, weeks or months of a period.

An order counts like in the Profit report: paid, not a test, by the day it was placed (in the hub's own time zone). A set
counts as the products in it. A model with several tags counts under each, so the rows of tags add up to more than the
units sold; "total" is what was really sold.
"""
from collections import defaultdict
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models import Category, Model, Order
from . import slicing
from .reports import SOLD, _aware, now
from .skus import items_of

BY = ("tag", "category", "color")
ROWS = 15


def _zone(db: Session) -> ZoneInfo:
    try:
        return ZoneInfo(slicing.cfg(db, "timezone") or "UTC")
    except Exception:  # noqa: BLE001 (a zone this machine doesn't know)
        return ZoneInfo("UTC")


def _start(d: date, step: str) -> date:
    return d if step == "day" else d - timedelta(days=d.weekday()) if step == "week" else d.replace(day=1)


def _next(d: date, step: str) -> date:
    return d + timedelta(days=1 if step == "day" else 7) if step != "month" else (d.replace(day=28) + timedelta(days=4)).replace(day=1)


def build(db: Session, days: int = 30, by: str = "tag") -> dict:
    zone, step = _zone(db), "day" if days <= 31 else "week" if days <= 120 else "month"
    today = now().astimezone(zone).date()
    first, columns = _start(today - timedelta(days=days - 1), step), []
    d = first
    while d <= today:
        columns.append(d)
        d = _next(d, step)
    at = {c: i for i, c in enumerate(columns)}
    cells: dict[str, list[int]] = defaultdict(lambda: [0] * len(columns))
    names: dict[str, str] = {}
    total, orders, bare = 0, 0, 0
    categories = {c.id: c.name for c in db.execute(select(Category)).scalars()}
    q = select(Order).options(selectinload(Order.lines)).where(
        Order.status.in_(SOLD), Order.is_test.is_(False), Order.placed_at >= now() - timedelta(days=days + 32))
    for o in db.execute(q).scalars():
        i = at.get(_start(_aware(o.placed_at).astimezone(zone).date(), step))
        if i is None:
            continue
        counted = False
        for ln in o.lines:
            for product, variant, n in items_of(db, ln):
                m = db.get(Model, product.model_id)
                words = (m.tags or []) if by == "tag" and m else [categories.get(m.category_id)] if by == "category" and m \
                    else [variant.color_name if variant else None] if by == "color" else []
                words = [" ".join(str(w).split()) for w in words if w and str(w).strip()]
                total, counted = total + n, True
                bare += 0 if words else n
                for w in words:
                    names.setdefault(w.lower(), w)              # as it was first written
                for k in {w.lower() for w in words}:
                    cells[k][i] += n
        orders += counted
    rows = sorted(({"name": names[k], "cells": v, "units": sum(v)} for k, v in cells.items()), key=lambda r: (-r["units"], r["name"].lower()))
    return {"days": days, "by": by, "step": step, "columns": [c.isoformat() for c in columns], "rows": rows[:ROWS],
            "more": max(0, len(rows) - ROWS), "total": total, "orders": orders, "without": bare}
