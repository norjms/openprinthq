"""Finished pieces on the shelf, and prints queued when too few are left (OPHQ-324).

A product (or each of its colors) can have a count of finished pieces and a lowest stock. When the count and what is
already in the queue for it come to less, the hub adds the missing prints as held jobs. A held job waits until a person
releases it, so nothing here makes a printer print, and a farm that can't hold jobs gets none.

A held job carries `FarmJob.restock` = "product:color:piece". A piece is one of each of the product's print files. When
all its jobs came off the plate well it goes on the count. When one failed, the piece is queued again. When a person
took one out of the queue, nothing more is queued for that product until its count or lowest stock is changed.
"""
from __future__ import annotations

from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..jobs import enqueue, event
from ..kv import set_setting, setting
from ..models import FarmJob, PlateCheck, Product, Variant

MOST_AT_ONCE = 50          # pieces queued for one product in one go
LIMIT = 100_000
PROBLEMS = "shelf_problems"      # {product and color: why nothing could be queued}
NO_MORE = "shelf_no_more"         # [product and color] a person took a waiting print out of the queue for

OPEN, GOOD, BAD, DECLINED = "open", "good", "bad", "declined"


def rows(p: Product) -> list[Product | Variant]:
    """What is counted: each active color of a product sold in colors, otherwise the product."""
    return [v for v in p.variants if v.active] if p.color_mode == "options" and p.variants else [p]


def _key(row: Product | Variant) -> str:
    return f"{row.product_id}:{row.id}" if isinstance(row, Variant) else f"{row.id}:0"


def _outcome(db: Session, fj: FarmJob) -> str:
    from .farm import ACTIVE
    if fj.status in ACTIVE:
        return OPEN
    check = db.execute(select(PlateCheck).where(PlateCheck.external_job_id == fj.external_id)
                       .order_by(PlateCheck.id.desc())).scalars().first()
    if check:
        if check.state == "waiting":
            return OPEN
        if check.state in ("passed", "failed"):
            return GOOD if check.state == "passed" else BAD
        return GOOD if fj.status == "completed" else BAD
    if fj.status == "completed":
        return GOOD
    return DECLINED if fj.status in ("cancelled", "deleted") and not fj.started_at else BAD


def _pieces(db: Session) -> dict[str, dict[str, list[FarmJob]]]:
    """{product and color: {piece: its jobs}} of everything that isn't settled."""
    out: dict[str, dict[str, list[FarmJob]]] = {}
    for fj in db.execute(select(FarmJob).where(FarmJob.restock.is_not(None))).scalars():
        key, _, piece = fj.restock.rpartition(":")
        out.setdefault(key, {}).setdefault(piece, []).append(fj)
    return out


def _state(db: Session, jobs: list[FarmJob]) -> str:
    states = {_outcome(db, fj) for fj in jobs}
    return next(s for s in (DECLINED, BAD, OPEN, GOOD) if s in states)


def _settle(db: Session, row: Product | Variant, pieces: dict[str, list[FarmJob]]) -> tuple[int, bool]:
    """Put what is done on the count. Answers how many pieces are still coming, and whether a person took one out."""
    coming, declined = 0, False
    for jobs in pieces.values():
        state = _state(db, jobs)
        if state == OPEN:
            coming += 1
            continue
        if state == GOOD:
            row.shelf = (row.shelf or 0) + 1
        declined = declined or state == DECLINED
        for fj in jobs:
            fj.restock = None
    return coming, declined


def _queue(db: Session, w, p: Product, row: Product | Variant, n: int) -> int:
    from .farm import _job_ids, product_files, upsert
    v = row if isinstance(row, Variant) else None
    work = product_files(db, w, p, v, 1, f"model:{p.model_id}", "Stock")
    for _ in range(n):
        piece = uuid4().hex[:12]
        for ref, _qty, label, model_id, filaments in work:
            name = f"Stock {row.sku} {label}"
            out = w.submit_job(file_ref=ref, quantity=1, job_name=name, held=True,
                               **({"filaments": filaments} if filaments else {}))
            for jid in _job_ids(out):
                fj, _ = upsert(db, jid, {"name": name, "status": "held", "model_id": model_id})
                fj.restock = f"{_key(row)}:{piece}"
            db.commit()       # the job is in the farm's queue: whatever comes next, it isn't added twice
    return n


def _why_not(w, p: Product) -> str | None:
    from .shop import print_files
    if not w.has("held"):
        return "This farm can't hold jobs, so nothing is queued on its own"
    if p.personalized:
        return "This product is made for each buyer, so it isn't printed for stock"
    if not print_files(p):
        return "This product has no print-ready file (sliced .3mf or .gcode) marked for production"
    return None


def check(db: Session) -> dict:
    """Count what was made, then queue held jobs for what is missing."""
    from .farm import _client
    waiting = _pieces(db)
    low, problems, queued = [], {}, 0
    before = setting(db, NO_MORE) or []
    no_more = set(before)
    for p in db.execute(select(Product)).scalars().all():
        for row in rows(p):
            pieces = waiting.get(_key(row), {})
            if not pieces and not row.shelf_min:
                continue
            coming, declined = _settle(db, row, pieces)
            if declined:
                no_more.add(_key(row))
            missing = (row.shelf_min or 0) - (row.shelf or 0) - coming
            if row.shelf_min and missing > 0 and _key(row) not in no_more:
                low.append((p, row, min(missing, MOST_AT_ONCE)))
    if no_more != set(before):
        set_setting(db, NO_MORE, sorted(no_more))
    db.commit()
    w = _client() if low else None
    for p, row, n in low:
        try:
            why = _why_not(w, p)
            if not why:
                _queue(db, w, p, row, n)
                queued += n
                event(db, f"model:{p.model_id}", f"{row.sku}: {row.shelf} on the shelf, {row.shelf_min} wanted. "
                      f"{n} more {'is' if n == 1 else 'are'} in the queue, held until someone releases {'it' if n == 1 else 'them'}")
        except Exception as e:  # noqa: BLE001  one product never keeps the others from being looked at
            why = (getattr(e, "message", None) or str(e))[:300]
        if why:
            problems[_key(row)] = why
            if (setting(db, PROBLEMS) or {}).get(_key(row)) != why:
                event(db, f"model:{p.model_id}", f"{row.sku}: stock is low, and nothing was queued. {why}", level="warn")
    if problems != (setting(db, PROBLEMS) or {}):
        set_setting(db, PROBLEMS, problems)
    db.commit()
    return {"low": len(low), "queued": queued, "problems": len(problems)}


def view(db: Session, p: Product) -> dict:
    waiting, problems, no_more = _pieces(db), setting(db, PROBLEMS) or {}, setting(db, NO_MORE) or []
    out = []
    for row in rows(p):
        states = [_state(db, jobs) for jobs in waiting.get(_key(row), {}).values()]
        out.append({"variant_id": row.id if isinstance(row, Variant) else None, "sku": row.sku,
                    "color_name": row.color_name if isinstance(row, Variant) else None,
                    "color_hex": row.color_hex if isinstance(row, Variant) else None,
                    "count": row.shelf or 0, "minimum": row.shelf_min or 0, "coming": states.count(OPEN),
                    "declined": bool(row.shelf_min) and _key(row) in no_more, "problem": problems.get(_key(row)) if row.shelf_min else None})
    return {"rows": out}


def save(db: Session, p: Product, items: list[dict], actor: str) -> dict:
    """Set counts and lowest stocks: [{variant_id, count, minimum}]; what isn't named stays."""
    mine = {r.id if isinstance(r, Variant) else None: r for r in rows(p)}
    for i in items:
        row = mine.get(i.get("variant_id"))
        if row is None:
            raise ValueError("That color isn't one of this product's anymore")
        said = []
        for field, column, word in (("count", "shelf", "on the shelf"), ("minimum", "shelf_min", "lowest stock")):
            value = i.get(field)
            if value is None or value == (getattr(row, column) or 0):
                continue
            if not 0 <= value <= LIMIT:
                raise ValueError(f"Give a number from 0 to {LIMIT}")
            setattr(row, column, value)
            said.append(f"{word} {value}")
        if said:
            no_more = setting(db, NO_MORE) or []
            if _key(row) in no_more:
                set_setting(db, NO_MORE, [k for k in no_more if k != _key(row)])
            event(db, f"model:{p.model_id}", f"{row.sku}: {', '.join(said)}", actor=actor)
    enqueue(db, "shelf.check", ref="shelf:check", delay=2)
    return view(db, p)
