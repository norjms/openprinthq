"""How far the filament goes: rolls still sealed, spools running low in a printer, and queued jobs that need more than
there is.

A spool that runs low while a sealed roll of the same filament is on the shelf is not a problem, so it is not
reported. The checks run after each refresh of the spool cache (every few minutes) and say each thing once, until it
has been solved.
"""
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..kv import set_setting, setting
from ..models import FarmJob, SpoolCache, SpoolMark
from .availability import FilamentNeed, Snapshot, norm_hex, norm_material

LOW_G = 150.0       # a spool with less than this left is low, unless the team chose another weight (filament_low_g)


def low_g(db: Session) -> float:
    try:
        return float(setting(db, "filament_low_g", LOW_G))
    except (TypeError, ValueError):
        return LOW_G


def _same(a: SpoolCache, b: SpoolCache) -> bool:
    """The same filament: the library's own filament, or else the same maker, material, name and color."""
    if a.filament_id and b.filament_id:
        return a.filament_id == b.filament_id

    def key(s):
        return ((s.vendor or "").strip().lower(), norm_material(s.material), (s.name or "").strip().lower(), norm_hex(s.color_hex))
    return key(a) == key(b)


def low_spools(db: Session, below: float | None = None) -> list[SpoolCache]:
    """Spools with little left and no sealed roll of the same filament to follow them, the emptiest first."""
    below = low_g(db) if below is None else below
    spools = list(db.execute(select(SpoolCache).where(SpoolCache.archived.is_(False))).scalars())
    sealed = [s for s in spools if s.sealed]
    return sorted((s for s in spools if (s.remaining_g or 0) < below and not any(_same(s, x) for x in sealed if x is not s)),
                  key=lambda s: s.remaining_g or 0)


# ---------------------------------------------------------------- used-up spools

ARCHIVE_G = 5.0      # what a used-up spool may still weigh on paper, when nobody chose another weight


def archive_rule(db: Session) -> dict:
    """Whether used-up spools go to the archive by themselves, and at how many grams left."""
    r = setting(db, "spool_archive") or {}
    return {"on": bool(r.get("on")), "g": float(r.get("g", ARCHIVE_G))}


def archive_empty(db: Session, slots: list[dict] | None) -> list[int]:
    """Put used-up spools in the archive. One that is loaded in a printer stays, and nothing happens while it isn't
    known what is loaded. A spool someone took back out of the archive isn't put there again until it was filled."""
    from ..jobs import event
    from . import spool_library as lib
    rule = archive_rule(db)
    if not rule["on"] or slots is None:
        return []
    loaded = {x["spool_id"] for x in slots}
    before = set(setting(db, "spools_archived") or [])
    filled, gone = set(), []
    for s in list(db.execute(select(SpoolCache).where(SpoolCache.archived.is_(False))).scalars()):
        if (s.remaining_g or 0) > rule["g"]:
            filled.add(s.spool_id)
            continue
        # Without a full weight the farm can't say what is left, and calls it 0.
        if not s.spool_weight_g or s.sealed or s.spool_id in loaded or s.spool_id in before:
            continue
        lib._call(lib._ophq().lib_archive, s.spool_id)
        event(db, f"spool:{s.spool_id}", f"{_what(s)} (S{s.spool_id}) went to the archive with {_grams(s.remaining_g or 0)} left")
        gone.append(s.spool_id)
        db.delete(s)
    now = (before - filled) | set(gone)
    if now != before:
        set_setting(db, "spools_archived", sorted(now))
    return gone


def mark_opened(db: Session, spool_id: int, opened: bool = True) -> dict:
    """Someone opened a sealed roll, or says it is sealed after all. Answers the spool."""
    from . import spool_library as lib
    lib.get_spool(db, spool_id)          # raises when there is no such spool
    row = db.execute(select(SpoolMark).where(SpoolMark.spool_id == spool_id)).scalar()
    if not row:
        row = SpoolMark(spool_id=spool_id)
        db.add(row)
    row.opened_at = datetime.now(timezone.utc) if opened else None
    db.flush()
    s = lib.get_spool(db, spool_id)
    kept = db.execute(select(SpoolCache).where(SpoolCache.spool_id == spool_id)).scalar()
    if kept:
        kept.sealed = bool(s.get("sealed"))
    return s


# ---------------------------------------------------------------- what the queue needs

def queue_needs(db: Session, orders: bool = True) -> tuple[dict[str, float], dict[str, FilamentNeed], dict[str, list[str]]]:
    """Grams, filament and job names of what is waiting to print, by filament. With orders false, jobs printed for an
    order are left out (the shopping list counts those by their order)."""
    from .farm import NOT_STARTED
    grams: dict[str, float] = {}
    needs: dict[str, FilamentNeed] = {}
    jobs: dict[str, list[str]] = {}
    for fj in db.execute(select(FarmJob).where(FarmJob.status.in_(NOT_STARTED))).scalars():
        if fj.order_refs and not orders:
            continue
        plan = fj.fil_plan or ([{"type": fj.material, "color": None, "g": fj.filament_g}] if fj.filament_g else [])
        for f in plan:
            g, material = float(f.get("g") or 0), f.get("type") or fj.material
            if g <= 0 or not material:
                continue
            need = FilamentNeed(material, None, norm_hex(f.get("color")), None)
            grams[need.key] = grams.get(need.key, 0) + g
            needs[need.key] = need
            names = jobs.setdefault(need.key, [])
            if fj.name and fj.name not in names:
                names.append(fj.name)
    return grams, needs, jobs


def queue_short(db: Session) -> list[dict]:
    """The filaments the waiting jobs need more of than all spools together hold."""
    grams, needs, jobs = queue_needs(db)
    if not grams:
        return []
    snap = Snapshot(parts={}, spools=list(db.execute(select(SpoolCache).where(SpoolCache.archived.is_(False))).scalars()))
    snap.fil_demand.update(grams)
    snap.fil_needs.update(needs)
    out = []
    for key, need in needs.items():
        left = snap.filament_available(need)
        if left < -0.5:
            out.append({"key": key, "material": need.material, "color_hex": need.color_hex, "need_g": round(grams[key]),
                        "have_g": round(snap.filament_on_hand(need)), "short_g": round(-left), "jobs": jobs.get(key, [])})
    return sorted(out, key=lambda x: -x["short_g"])


# ---------------------------------------------------------------- what someone decided about a low spool

def wanted_item(s: SpoolCache) -> dict:
    """What goes on the shopping list for one more roll of this spool's filament. The name without the material, as the
    list shows both."""
    material, name = (s.material or "PLA").strip(), (s.name or "").strip()
    if name.lower().startswith(material.lower()):
        name = name[len(material):].strip()
    return {"material": material, "color": norm_hex(s.color_hex) or "", "name": name or None, "filament_id": s.filament_id,
            "grams": None, "spool": s.spool_id}


def quiet(db: Session) -> dict[int, dict]:
    """The rolls nobody wants to hear about again: {spool id: {what, by, at}}."""
    return {int(k): v for k, v in (setting(db, "filament_low_quiet") or {}).items()}


def set_quiet(db: Session, spool_id: int, on: bool, actor: str = "") -> None:
    now = {k: v for k, v in quiet(db).items() if k != spool_id}
    if on:
        s = db.execute(select(SpoolCache).where(SpoolCache.spool_id == spool_id)).scalar()
        now[spool_id] = {"what": _what(s) if s else f"spool S{spool_id}", "by": actor, "at": datetime.now(timezone.utc).isoformat()}
    set_setting(db, "filament_low_quiet", {str(k): v for k, v in now.items()})


def _forget_gone(db: Session, hushed: dict[int, dict]) -> dict[int, dict]:
    """Without the rolls that were archived or deleted: another roll may get the number, and one that is put back in
    stock counts again. Nothing is forgotten while the hub knows no spools at all."""
    here = set(db.execute(select(SpoolCache.spool_id).where(SpoolCache.archived.is_(False))).scalars())
    if here and not set(hushed) <= here:
        hushed = {k: v for k, v in hushed.items() if k in here}
        set_setting(db, "filament_low_quiet", {str(k): v for k, v in hushed.items()})
    return hushed


# ---------------------------------------------------------------- the alerts

def _grams(g: float) -> str:
    return f"{g / 1000:.2f} kg" if g >= 1000 else f"{round(g)} g"


def _what(s) -> str:
    """Maker, material and name, the material once: "Acme PLA Matte", not "Acme PLA PLA Matte"."""
    material, name = (s.material or "").strip(), (s.name or "").strip()
    return " ".join(x for x in (s.vendor, None if name.lower().startswith(material.lower()) else material, name) if x) or f"spool S{s.spool_id}"


def check(db: Session, slots: list[dict] | None = None) -> dict:
    """Say which loaded spools ran low and which filament the queue is short of; close what has been solved. `slots` is
    what is loaded where: [{spool_id, printer, slot}]; None when that isn't known, and then nothing about it changes."""
    from .alert_inbox import resolve
    from .alerts import notify
    from .farm import _link
    before = setting(db, "filament_told")
    told = dict(before or {})
    out = {"low": [], "short": []}
    if slots is not None:
        hushed = _forget_gone(db, quiet(db))
        low = {s.spool_id: s for s in low_spools(db) if s.spool_id not in hushed}
        now_low = {f"low:{x['spool_id']}": x for x in slots if x["spool_id"] in low}
        for ref, x in now_low.items():
            out["low"].append(x["spool_id"])
            if ref in told:
                continue
            told[ref] = True
            if before is None:           # the first look ever: what is low already is no news
                continue
            s, where = low[x["spool_id"]], " ".join(v for v in (x.get("printer"), x.get("slot")) if v)
            notify(db, "filament_low", f"{where}: filament is running low", f"{_grams(s.remaining_g or 0)} of {_what(s)} left, "
                   "and there is no sealed roll of it.", link=_link("/apps/farm/app/filament"), ref=f"alert:{ref}",
                   subject={"printer": x.get("printer"), "slot": x.get("slot"), "spool": s.spool_id})
        for ref in [k for k in told if k.startswith("low:") and k not in now_low]:
            del told[ref]
            resolve(db, f"alert:{ref}", "there is enough filament again, or the spool was taken out")
    short = {f"short:{x['key']}": x for x in queue_short(db)}
    for ref, x in short.items():
        out["short"].append(x["key"])
        if ref in told:
            continue
        told[ref] = True
        if before is None:
            continue
        n = len(x["jobs"])
        notify(db, "filament_short", f"Not enough {x['material']} for the queue",
               f"The waiting jobs need {_grams(x['need_g'])} of {x['material']}{' ' + x['color_hex'] if x['color_hex'] else ''}, and "
               f"there is {_grams(x['have_g'])}." + (f" {x['jobs'][0]}{f' and {n - 1} more' if n > 1 else ''}." if n else ""),
               link=_link("/planner"), ref=f"alert:{ref}", subject={"material": x["material"], "color": x["color_hex"], "short_g": x["short_g"]})
    for ref in [k for k in told if k.startswith("short:") and k not in short]:
        del told[ref]
        resolve(db, f"alert:{ref}", "there is enough filament for the queue")
    if told != before:
        set_setting(db, "filament_told", told)
    return out


def loaded_slots(db: Session) -> list[dict] | None:
    """Which spool is in which printer's slot, from the farm. None when it can't be asked."""
    from . import spool_library as lib
    if not lib.farm_library():
        return None
    try:
        a = lib._context(db, lib._ophq(), want=("assigned",))["assigned"]
    except Exception:  # noqa: BLE001
        return None
    return [{"spool_id": k, "printer": v.get("printer"), "slot": v.get("slot_label")} for k, v in a.items()]
