"""Farm reports: failures and waste (from the farm job mirror and plate checks), printer use, and profit per
SKU and per printer-hour (from approved slices, BOM parts and prices).

Grams per job are the farm's estimate from the sliced file; a failed or cancelled job counts the share it got
through (its progress, else its run time against the estimate). Costs use the same prices as the slicing cost
(Spoolman or team material prices, printer hourly rates). Revenue is units sold at list price."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import FarmJob, Model, Order, PartCache, PlateCheck, PrinterProfile, Product
from . import slicing
from .farm import FAIL_REASONS, _aware

SOLD = ("processing", "completed", "on-hold")


def now():
    return datetime.now(timezone.utc)


def _rates(db: Session) -> tuple[dict, float]:
    by_name = {p.name: p.hourly_rate for p in db.execute(select(PrinterProfile)).scalars() if p.hourly_rate is not None}
    return by_name, float(slicing.cfg(db, "printer_hourly_rate") or 0)


def _job_numbers(fj: FarmJob) -> dict:
    st, en = _aware(fj.started_at), _aware(fj.completed_at)
    ran_h = (en - st).total_seconds() / 3600 if st and en and en > st else None
    est_h = (fj.est_time_s or 0) / 3600 or None
    grams = float(fj.filament_g or 0)
    measured = fj.used_g if fj.used_source in ("printer", "weighed") else None
    if fj.status == "completed":
        share = 1.0
    elif fj.progress:
        share = min(1.0, max(0.0, float(fj.progress) / 100))
    elif ran_h and est_h:
        share = min(1.0, ran_h / est_h)
    else:
        share = 1.0 if fj.status == "failed" else 0.0
    hours = ran_h if ran_h is not None else (est_h or 0) * share
    return {"hours": hours, "grams": measured if measured is not None else grams * share, "share": share,
            "measured": measured is not None}


def _rate(d: dict) -> float | None:
    """Of the prints that ended by themselves, how many came out: the same rule as the farm's own statistics."""
    ended = d["ok"] + d["failed"]
    return round(100 * d["ok"] / ended, 1) if ended else None


def farm(db: Session, days: int = 30) -> dict:
    from ..kv import read_cache
    with read_cache():
        return _farm(db, days)


def _farm(db: Session, days: int) -> dict:
    since = now() - timedelta(days=days)
    rates, default_rate = _rates(db)
    jobs = list(db.execute(select(FarmJob).where(FarmJob.status.in_(("completed", "failed", "cancelled")),
                                                 FarmJob.completed_at >= since)).scalars())
    checks = {c.external_job_id: c for c in db.execute(select(PlateCheck).where(PlateCheck.created_at >= since - timedelta(days=1))).scalars()}
    models = {m.id: m for m in db.execute(select(Model).where(Model.id.in_({j.model_id for j in jobs if j.model_id}))).scalars()} \
        if jobs else {}
    ppk_cache = {}

    def ppg(material):
        k = (material or "PLA").upper()
        if k not in ppk_cache:
            ppk_cache[k] = slicing.price_per_kg(db, k)[0] / 1000
        return ppk_cache[k]

    tot = defaultdict(float)
    printers = defaultdict(lambda: defaultdict(float))
    reasons = defaultdict(lambda: {"count": 0, "grams": 0.0, "hours": 0.0})
    by_model = defaultdict(lambda: defaultdict(float))
    for fj in jobs:
        n = _job_numbers(fj)
        chk = checks.get(fj.external_id)
        failed = fj.status != "completed" or (chk is not None and chk.state == "failed")
        if fj.status == "cancelled" and n["share"] == 0 and not (chk and chk.state == "failed"):
            continue              # cancelled before it started: no print, no waste
        rate = rates.get(fj.printer_name, default_rate)
        cost = n["grams"] * ppg(fj.material) + n["hours"] * rate
        p = printers[fj.printer_name or "unknown"]
        p["jobs"] += 1
        p["hours"] += n["hours"]
        tot["jobs"] += 1
        tot["hours"] += n["hours"]
        tot["grams"] += n["grams"]
        if n["measured"]:
            tot["measured_jobs"] += 1
            tot["measured_g"] += n["grams"]
        m = by_model[fj.model_id] if fj.model_id else None
        # Canceled by a person: what it used is wasted, but it says nothing about how well the printer prints.
        stopped = fj.status == "cancelled" and not (chk is not None and chk.state == "failed")
        if m is not None:
            m["jobs"] += 1
            m["ended"] += not stopped
        if failed:
            if chk is not None and chk.state == "failed":
                key = FAIL_REASONS.get(chk.reason, chk.reason or "Other")
            elif fj.status == "cancelled":
                key = "Canceled mid-print"
            else:
                key = "Failed in the farm" + (f": {fj.error[:60]}" if fj.error else "")
            r = reasons[key]
            r["count"] += 1
            r["grams"] += n["grams"]
            r["hours"] += n["hours"]
            for d in (tot, p):
                d["cancelled" if stopped else "failed"] += 1
                d["waste_g"] += n["grams"]
                d["waste_h"] += n["hours"]
                d["waste_cost"] += cost
            if m is not None:
                m["failed"] += not stopped
                m["waste_g"] += n["grams"]
                m["waste_cost"] += cost
        else:
            tot["ok"] += 1
            p["ok"] += 1
    period_h = days * 24
    rnd = lambda v, k=1: round(v, k)  # noqa: E731
    out_printers = []
    for name, p in sorted(printers.items()):
        out_printers.append({"printer": name, "jobs": int(p["jobs"]), "ok": int(p["ok"]), "failed": int(p["failed"]),
                             "cancelled": int(p["cancelled"]), "success_rate": _rate(p),
                             "print_hours": rnd(p["hours"]), "utilisation": rnd(100 * p["hours"] / period_h),
                             "waste_g": rnd(p["waste_g"]), "waste_hours": rnd(p["waste_h"]), "waste_cost": rnd(p["waste_cost"], 2)})
    out_models = []
    for mid, m in by_model.items():
        if not m["failed"]:
            continue
        mm = models.get(mid)
        out_models.append({"model_id": mid, "code": mm.code if mm else None, "name": mm.name if mm else None,
                           "jobs": int(m["jobs"]), "failed": int(m["failed"]), "failure_rate": rnd(100 * m["failed"] / m["ended"]) if m["ended"] else None,
                           "waste_g": rnd(m["waste_g"]), "waste_cost": rnd(m["waste_cost"], 2)})
    out_models.sort(key=lambda x: (-x["waste_cost"], -x["failed"]))
    return {"days": days, "since": since.isoformat(),
            "totals": {"jobs": int(tot["jobs"]), "ok": int(tot["ok"]), "failed": int(tot["failed"]),
                       "cancelled": int(tot["cancelled"]), "success_rate": _rate(tot),
                       "print_hours": rnd(tot["hours"]), "filament_g": rnd(tot["grams"]), "waste_g": rnd(tot["waste_g"]),
                       "measured_jobs": int(tot["measured_jobs"]), "measured_g": rnd(tot["measured_g"]),
                       "waste_hours": rnd(tot["waste_h"]), "waste_cost": rnd(tot["waste_cost"], 2)},
            "printers": out_printers,
            "reasons": sorted(({"reason": k, "count": v["count"], "waste_g": rnd(v["grams"]), "waste_hours": rnd(v["hours"])}
                               for k, v in reasons.items()), key=lambda x: -x["count"]),
            "models": out_models[:25]}


def clean_tags(tags) -> list[str]:
    """Words for a job: trimmed, each once however it is capitalized, 12 at most."""
    out = {}
    for t in tags or []:
        t = " ".join(str(t).split())[:40]
        if t:
            out.setdefault(t.lower(), t)
    return list(out.values())[:12]


def prints(db: Session, days: int = 30, show: int = 300) -> dict:
    """The prints that ended: each with its grams per filament and its tags, and what they add up to per color and tag."""
    from ..kv import read_cache
    from .filament_use import by_filament
    with read_cache():
        since = now() - timedelta(days=days)
        rates, default_rate = _rates(db)
        jobs = list(db.execute(select(FarmJob).where(FarmJob.status.in_(("completed", "failed", "cancelled")),
                                                     FarmJob.completed_at >= since)
                               .order_by(FarmJob.completed_at.desc(), FarmJob.id.desc())).scalars())
        models = {m.id: m for m in db.execute(select(Model).where(Model.id.in_({j.model_id for j in jobs if j.model_id}))).scalars()} \
            if jobs else {}
        price: dict = {}

        def cost_g(material):
            k = (material or "PLA").upper()
            if k not in price:
                price[k] = slicing.price_per_kg(db, k)[0] / 1000
            return price[k]

        rows, colors, tags = [], {}, {}
        for fj in jobs:
            n = _job_numbers(fj)
            if fj.status == "cancelled" and n["share"] == 0:
                continue                      # canceled before it started
            fils = by_filament(fj, n["grams"])
            cost = sum(f["g"] * cost_g(f["type"]) for f in fils) + n["hours"] * rates.get(fj.printer_name, default_rate)
            for f in fils:
                c = colors.setdefault((f["type"], f["color"]), {"type": f["type"], "color": f["color"], "names": [], "jobs": set(),
                                                                "g": 0.0, "failed_g": 0.0, "cost": 0.0})
                if f["name"] and f["name"] not in c["names"]:
                    c["names"].append(f["name"])
                c["jobs"].add(fj.id)
                c["g"] += f["g"]
                c["failed_g"] += f["g"] if fj.status != "completed" else 0
                c["cost"] += f["g"] * cost_g(f["type"])
            for t in fj.tags or []:
                x = tags.setdefault(t.lower(), {"tag": t, "jobs": 0, "ok": 0, "g": 0.0, "hours": 0.0, "cost": 0.0})
                x["jobs"] += 1
                x["ok"] += fj.status == "completed"
                x["g"] += n["grams"]
                x["hours"] += n["hours"]
                x["cost"] += cost
            if len(rows) < show:
                m = models.get(fj.model_id)
                rows.append({"id": fj.id, "name": fj.name, "status": fj.status, "printer": fj.printer_name,
                             "model_id": fj.model_id, "model": m.name if m else None, "at": fj.completed_at.isoformat(),
                             "hours": round(n["hours"], 2), "g": round(n["grams"], 1), "measured": n["measured"],
                             "cost": round(cost, 2), "orders": fj.order_refs or [], "tags": fj.tags or [],
                             "filaments": [{**f, "g": round(f["g"], 1)} for f in fils]})
        return {"days": days, "prints": rows, "more": max(0, len(jobs) - show),
                "colors": sorted(({"type": c["type"], "color": c["color"], "name": ", ".join(c["names"][:3]) or None, "jobs": len(c["jobs"]),
                                   "g": round(c["g"], 1), "failed_g": round(c["failed_g"], 1), "cost": round(c["cost"], 2)}
                                  for c in colors.values()), key=lambda x: -x["g"]),
                "tags": sorted(({**x, "g": round(x["g"], 1), "hours": round(x["hours"], 1), "cost": round(x["cost"], 2)}
                                for x in tags.values()), key=lambda x: (-x["jobs"], x["tag"].lower()))}


def set_tags(db: Session, ids: list[int], add: list[str], remove: list[str]) -> int:
    drop, n = {t.lower() for t in clean_tags(remove)}, 0
    for fj in db.execute(select(FarmJob).where(FarmJob.id.in_(ids[:500]))).scalars():
        fj.tags = clean_tags([t for t in fj.tags or [] if t.lower() not in drop] + list(add)) or None
        n += 1
    return n


def grant_cost(g, days: int) -> float:
    """What a license cost in the last `days`: a monthly or yearly price for the time it ran, a purchase on its day."""
    from datetime import date
    if not g.price:
        return 0.0
    today, first = date.today(), date.today() - timedelta(days=days)
    start = g.starts_on or (_aware(g.created_at).date() if g.created_at else first)
    if (g.price_per or "month") == "once":
        return float(g.price) if first < start <= today else 0.0
    end = today if g.auto_renews or not g.expires_on else min(today, g.expires_on)
    ran = (end - max(start, first)).days
    return max(0, ran) * float(g.price) / (365.25 if g.price_per == "year" else 30.4375)


def license_costs(db: Session, days: int, rows: list[dict]) -> list[dict]:
    """Per designer: what their licenses cost and what the models under them earned in the same time."""
    from ..models import LicenseGrant
    grants = defaultdict(list)
    for g in db.execute(select(LicenseGrant)).scalars():
        grants[g.designer_id].append(g)
    if not grants:
        return []
    of = dict(db.execute(select(Model.id, Model.designer_id).where(Model.license_code == "COMMERCIAL",
                                                                   Model.designer_id.in_(grants))).all())
    out = []
    for did, gs in grants.items():
        mine = [r for r in rows if of.get(r["model_id"]) == did]
        cost, earned = sum(grant_cost(g, days) for g in gs), sum(r["profit"] or 0 for r in mine)
        out.append({"designer_id": did, "designer": gs[0].designer.name if gs[0].designer else None,
                    "licenses": ", ".join(g.name for g in gs), "priced": any(g.price is not None for g in gs),
                    "cost": round(cost, 2), "units": sum(r["units_sold"] for r in mine),
                    "revenue": round(sum(r["revenue"] or 0 for r in mine), 2), "profit": round(earned, 2),
                    "left": round(earned - cost, 2)})
    return sorted(out, key=lambda x: (-x["cost"], x["designer"] or ""))


def _part_cost(db: Session, cache: dict, part_id: int) -> float | None:
    if part_id not in cache:
        pc = db.execute(select(PartCache).where(PartCache.inventree_part_id == part_id)).scalar()
        best = None
        for s in (pc.suppliers if pc else []) or []:
            try:
                unit = float(s.get("price")) / max(1.0, float(s.get("pack_qty") or 1))
            except (TypeError, ValueError):
                continue
            best = unit if best is None else min(best, unit)
        cache[part_id] = best
    return cache[part_id]


def profit(db: Session, days: int = 30) -> dict:
    from ..kv import read_cache
    with read_cache():
        return _profit(db, days)


def _profit(db: Session, days: int) -> dict:
    from sqlalchemy.orm import selectinload
    from ..models import SliceResult
    since = now() - timedelta(days=days)
    prof = slicing.default_profile(db)
    results = {r.model_id: r for r in db.execute(select(SliceResult).where(SliceResult.profile_id == prof.id)).scalars()} \
        if prof else {}
    from .skus import items_of
    sold = defaultdict(int)
    for o in db.execute(select(Order).where(Order.status.in_(SOLD), Order.is_test.is_(False),
                                            Order.placed_at >= since)).scalars():
        for ln in o.lines:
            items = items_of(db, ln)
            for prod, v, n in items:
                sold[(v or prod).sku] += n
            if ln.sku and not items:
                sold[ln.sku] += ln.qty
    from .filament_use import model_ratios
    ratios = model_ratios(db)
    pcache, rows, unpriced, uncosted = {}, [], 0, 0
    q = select(Product).options(selectinload(Product.model).selectinload(Model.product), selectinload(Product.variants),
                                selectinload(Product.parts),
                                selectinload(Product.filaments))
    for p in db.execute(q).scalars():
        m = p.model
        if not m or m.status == "archived":
            continue
        r = results.get(m.id)
        stats = (r.approved_stats if r and r.approved_file_ids else None) or None
        c = slicing.cost_of(db, m, prof, stats) if stats and prof else None
        copies = max(1, int((stats or {}).get("copies") or 1))
        hours = (stats or {}).get("time_s", 0) / 3600 / copies if stats else None
        targets = [(v.sku, v.price, f"{p.title} ({v.color_name})") for v in p.variants if v.active] \
            if p.color_mode == "options" and any(v.active for v in p.variants) else [(p.sku, None, p.title)]
        for sku, vprice, title in targets:
            price = vprice or p.sale_price or p.price
            parts = 0.0
            missing_part_price = False
            vid = next((v.id for v in p.variants if v.sku == sku), None)
            for b in p.parts:
                if b.variant_id and b.variant_id != vid:
                    continue          # a part only some colours use
                u = _part_cost(db, pcache, b.inventree_part_id)
                if u is None:
                    missing_part_price = True
                else:
                    parts += u * b.qty
            rt = ratios.get(m.id)
            mat = c["material"] if c else None
            if c and rt and rt["prints"] >= 1:
                mat = round(c["material"] * rt["ratio"], 2)     # what the printer or the scale says it really uses
            cost = (c["total"] - c["material"] + mat + parts) if c else None
            margin = (price - cost) if price is not None and cost is not None else None
            units = sold.get(sku, 0)
            if price is None:
                unpriced += 1
            if cost is None:
                uncosted += 1
            rows.append({"sku": sku, "title": title, "model_id": m.id, "live": p.live, "price": price,
                         "material_cost": mat, "material_estimate": c["material"] if c else None,
                         "material_basis": f"measured ({rt['prints']} prints, {round(100 * rt['ratio'])}% of estimate)"
                                           if c and rt else "estimate",
                         "machine_cost": c["machine"] if c else None,
                         "parts_cost": round(parts, 2) if p.parts else 0, "parts_price_missing": missing_part_price,
                         "cost": round(cost, 2) if cost is not None else None,
                         "margin": round(margin, 2) if margin is not None else None,
                         "margin_pct": round(100 * margin / price, 1) if margin is not None and price else None,
                         "print_hours": round(hours, 2) if hours else None,
                         "per_printer_hour": round(margin / hours, 2) if margin is not None and hours else None,
                         "units_sold": units, "revenue": round(units * price, 2) if price is not None else None,
                         "profit": round(units * margin, 2) if margin is not None else None})
    rows.sort(key=lambda x: (-(x["profit"] or 0), -(x["margin"] if x["margin"] is not None else -1e9), x["sku"] or ""))
    sold_rows = [x for x in rows if x["units_sold"]]
    licenses = license_costs(db, days, rows)
    return {"days": days, "printer": prof.name if prof else None, "rows": rows, "licenses": licenses,
            "totals": {"license_cost": round(sum(x["cost"] for x in licenses), 2), "units": sum(x["units_sold"] for x in rows), "revenue": round(sum(x["revenue"] or 0 for x in sold_rows), 2),
                       "profit": round(sum(x["profit"] or 0 for x in sold_rows), 2),
                       "priced": len(rows) - unpriced, "unpriced": unpriced, "uncosted": uncosted}}


CSV = {
    "colors": ("colors", ["type", "color", "name", "jobs", "g", "failed_g", "cost"]),
    "tags": ("tags", ["tag", "jobs", "ok", "g", "hours", "cost"]),
    "prints": ("prints", ["at", "name", "model", "printer", "status", "hours", "g", "filaments", "tags", "cost"]),
    "licenses": ("licenses", ["designer", "licenses", "cost", "units", "revenue", "profit", "left"]),
    "printers": ("printers", ["printer", "jobs", "ok", "failed", "success_rate", "print_hours", "utilisation", "waste_g",
                              "waste_hours", "waste_cost", "cancelled"]),
    "reasons": ("reasons", ["reason", "count", "waste_g", "waste_hours"]),
    "models": ("models", ["code", "name", "jobs", "failed", "failure_rate", "waste_g", "waste_cost"]),
    "profit": ("rows", ["sku", "title", "live", "price", "material_cost", "material_estimate", "material_basis", "machine_cost", "parts_cost", "cost", "margin",
                        "margin_pct", "print_hours", "per_printer_hour", "units_sold", "revenue", "profit"]),
}


def csv_text(db: Session, kind: str, days: int) -> str:
    import csv
    import io
    key, cols = CSV[kind]
    data = profit(db, days) if kind in ("profit", "licenses") else prints(db, days, 20000) if kind in ("colors", "tags", "prints") \
        else farm(db, days)
    if kind == "prints":
        data["prints"] = [{**r, "tags": ", ".join(r["tags"]), "filaments": "; ".join(
            f"{f['name'] or f['type'] or 'Filament'}{' #' + f['color'] if f['color'] else ''}: {f['g']} g" for f in r["filaments"])}
            for r in data["prints"]]
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(cols)
    for r in data[key]:
        w.writerow(["" if r.get(c) is None else r.get(c) for c in cols])
    return buf.getvalue()
