"""Supply math: what can be built right now, what open orders need, and what to buy.

Pools:
  parts     InvenTree in_stock minus InvenTree allocations minus open-order demand
  filament  Spoolman remaining grams per matching filament minus open-order demand
A product's buildable units = min over its BOM lines of floor(pool / per-unit need).
"""
import math
import re
from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..models import Product, Variant, BomFilament, BomPart, PartCache, SpoolCache, FilamentCatalog, Order, OrderLine

OPEN_STATUSES = ("pending", "processing", "on-hold")
HEX_TOLERANCE = 48.0


def norm_material(m: str | None) -> str:
    m = (m or "PLA").upper().replace(" ", "")
    m = m.replace("SILKPLA", "PLA-SILK")
    return m


def norm_hex(h: str | None) -> str | None:
    if not h:
        return None
    h = h.strip().lstrip("#")
    if len(h) >= 6 and re.fullmatch(r"[0-9a-fA-F]{6,8}", h):
        return "#" + h[:6].upper()
    return None


def hex_dist(a: str, b: str) -> float:
    a, b = a.lstrip("#"), b.lstrip("#")
    ra, ga, ba = int(a[0:2], 16), int(a[2:4], 16), int(a[4:6], 16)
    rb, gb, bb = int(b[0:2], 16), int(b[2:4], 16), int(b[4:6], 16)
    rm = (ra + rb) / 2
    return math.sqrt((2 + rm / 256) * (ra - rb) ** 2 + 4 * (ga - gb) ** 2 + (2 + (255 - rm) / 256) * (ba - bb) ** 2)


@dataclass
class FilamentNeed:
    material: str
    color_name: str | None
    color_hex: str | None
    filament_id: int | None

    @property
    def key(self) -> str:
        if self.filament_id:
            return f"fid:{self.filament_id}"
        return f"{norm_material(self.material)}|{(norm_hex(self.color_hex) or '')}|{(self.color_name or '').strip().lower()}"

    @property
    def label(self) -> str:
        return " ".join(x for x in [self.color_name, self.material] if x) or self.key


def effective_need(line: BomFilament, variant: Variant | None) -> FilamentNeed:
    if line.follows_variant and variant:
        return FilamentNeed(variant.material or line.material, variant.color_name, variant.color_hex,
                            variant.spoolman_filament_id)
    return FilamentNeed(line.material, line.color_name, line.color_hex, line.spoolman_filament_id)


def same_material(need: str | None, spool: str | None) -> bool:
    """A Bambu Lab line in the materials list ("PLA Basic", "PLA Metal", "PETG HF") is its filament type ("PLA",
    "PETG") for matching spools, which Spoolman files under the type; the colour then decides."""
    if norm_material(need) == norm_material(spool):
        return True
    if "SUPPORT" in (need or "").upper() or "SUPPORT" in (spool or "").upper():
        return False
    from .slicing import material_type
    return material_type(need) == material_type(spool)


def spool_matches(need: FilamentNeed, s: SpoolCache) -> bool:
    if s.archived:
        return False
    if need.filament_id:
        return s.filament_id == need.filament_id
    if not same_material(need.material, s.material):
        return False
    nh, sh = norm_hex(need.color_hex), norm_hex(s.color_hex)
    if nh and sh:
        return hex_dist(nh, sh) <= HEX_TOLERANCE
    if need.color_name:
        return need.color_name.strip().lower() in (s.name or "").lower()
    return True   # material only: any color of that material


# Words in a material or a filament's name that make it another kind of filament than the plain one: they print or
# look different, so one is never offered in place of the other. Each group is one kind.
KINDS = (("SILK",), ("MATTE", "MATT"), ("AERO", "LW", "FOAMING"), ("GLOW", "GLOW-IN-THE-DARK", "LUMINOUS"), ("WOOD",), ("MARBLE",),
         ("METAL", "METALLIC"), ("SPARKLE", "GLITTER", "GALAXY"), ("TRANSLUCENT", "TRANSPARENT", "CLEAR"),
         ("GRADIENT", "RAINBOW", "MULTICOLOR", "DUAL", "TRICOLOR", "CORED"), ("CF", "GF"), ("SUPPORT",))


def _words(*texts: str | None) -> set[str]:
    return set(re.findall(r"[A-Z0-9]+", " ".join(t for t in texts if t).upper()))


def filament_kinds(*texts: str | None) -> set[str]:
    w = _words(*texts)
    return {k[0] for k in KINDS if w & set(k)}


def best_filament(need: FilamentNeed, catalog: list[FilamentCatalog]) -> FilamentCatalog | None:
    """What to buy for a need: the filament linked to it, or else the same material line, then the closest color.
    None when nothing in the library is close: a wrong filament is worse than none."""
    if need.filament_id:
        linked = next((f for f in catalog if f.filament_id == need.filament_id), None)
        if linked:
            return linked
    want, name = norm_hex(need.color_hex), (need.color_name or "").strip().lower()
    if not want and not name:
        return None                       # any color would do, so there is no one filament to name
    kinds = filament_kinds(need.material, need.color_name)
    line = _words(need.material)
    best = None
    for f in catalog:
        if not same_material(need.material, f.material) or filament_kinds(f.material, f.name) != kinds:
            continue
        have = norm_hex(f.color_hex)
        if want and have:
            off = hex_dist(want, have)
            if off > HEX_TOLERANCE:
                continue
        elif name and _words(name) <= _words(f.name):
            off = HEX_TOLERANCE           # the name says it, though no color is on record to compare
        else:
            continue
        rank = (0 if line <= _words(f.material, f.name) else 1, round(off, 1), f.filament_id)
        if best is None or rank < best[0]:
            best = (rank, f)
    return best[1] if best else None


def shop_of(url: str | None) -> dict | None:
    """Where a filament's link leads: the shop's name (its address without www) and the link."""
    from urllib.parse import urlsplit
    try:
        u = urlsplit((url or "").strip())
    except ValueError:
        return None
    host = (u.hostname or "").removeprefix("www.")
    return {"name": host, "link": url.strip()} if u.scheme in ("http", "https") and host else None


@dataclass
class Snapshot:
    parts: dict[int, PartCache]
    spools: list[SpoolCache]
    part_demand: dict[int, float] = field(default_factory=lambda: defaultdict(float))
    fil_demand: dict[str, float] = field(default_factory=lambda: defaultdict(float))
    fil_needs: dict[str, FilamentNeed] = field(default_factory=dict)

    def filament_on_hand(self, need: FilamentNeed) -> float:
        return sum(s.remaining_g for s in self.spools if spool_matches(need, s))

    def part_available(self, pid: int) -> float:
        p = self.parts.get(pid)
        if not p:
            return 0.0
        return p.in_stock - p.allocated - self.part_demand.get(pid, 0)

    def filament_available(self, need: FilamentNeed) -> float:
        """Filament on hand for this need less what open orders want from the same spools. Two needs can draw on
        the same spools (say "any black PLA" and "Bambu black PLA"); another need's demand counts here in
        proportion to how much of its matching filament is also this need's."""
        mine = {s.spool_id: s.remaining_g for s in self.spools if spool_matches(need, s)}
        on_hand = sum(mine.values())
        taken = 0.0
        for key, g in self.fil_demand.items():
            if not g:
                continue
            if key == need.key:
                taken += g
                continue
            other = self.fil_needs.get(key)
            if other is None:
                continue
            theirs = {s.spool_id: s.remaining_g for s in self.spools if spool_matches(other, s)}
            tot = sum(theirs.values())
            shared = sum(v for k, v in theirs.items() if k in mine)
            if tot > 0 and shared > 0:
                taken += g * shared / tot
        return on_hand - taken

    def reserve(self, product: Product, variant: Variant | None, units: float):
        """Count `units` of a product as wanted, so later checks see what is left (a cart checked as a whole)."""
        for kind, ref, qty, _ in unit_requirements(product, variant):
            if kind == "part":
                self.part_demand[ref] += qty * units
            else:
                self.fil_demand[ref.key] += qty * units
                self.fil_needs[ref.key] = ref


def unit_requirements(product: Product, variant: Variant | None):
    """Yield ('part', part_id, qty, name) and ('filament', FilamentNeed, grams, label) for one unit."""
    for bp in product.parts:
        if bp.variant_id and (not variant or bp.variant_id != variant.id):
            continue
        yield "part", bp.inventree_part_id, bp.qty, bp.name
    for bf in product.filaments:
        g = (bf.grams or 0) * (1 + (bf.waste_pct or 0) / 100)
        if g <= 0:
            continue
        need = effective_need(bf, variant)
        yield "filament", need, g, need.label


def load_snapshot(db: Session) -> Snapshot:
    parts = {p.inventree_part_id: p for p in db.execute(select(PartCache)).scalars()}
    spools = list(db.execute(select(SpoolCache).where(SpoolCache.archived.is_(False))).scalars())
    snap = Snapshot(parts=parts, spools=spools)
    lines = db.execute(
        select(OrderLine).join(Order).where(Order.status.in_(OPEN_STATUSES), Order.consumed.is_(False))
        .options(selectinload(OrderLine.order))
    ).scalars().all()
    from .skus import items_of
    for product, variant, n in (x for ln in lines for x in items_of(db, ln)):
        for kind, ref, qty, _ in unit_requirements(product, variant):
            if kind == "part":
                snap.part_demand[ref] += qty * n
            else:
                snap.fil_demand[ref.key] += qty * n
                snap.fil_needs[ref.key] = ref
    return snap


def buildable(snap: Snapshot, product: Product, variant: Variant | None) -> dict:
    lines = []
    units = None
    for kind, ref, qty, label in unit_requirements(product, variant):
        if kind == "part":
            avail = snap.part_available(ref)
            on_hand = snap.parts[ref].in_stock if ref in snap.parts else 0
        else:
            avail = snap.filament_available(ref)
            on_hand = snap.filament_on_hand(ref)
        can = max(0, math.floor(avail / qty + 1e-9)) if qty > 0 else None
        lines.append({"kind": kind, "label": label, "per_unit": round(qty, 2), "on_hand": round(on_hand, 2),
                      "available": round(avail, 2), "units": can,
                      "ref": ref if kind == "part" else ref.key})
        if can is not None:
            units = can if units is None else min(units, can)
    limiting = None
    if lines and units is not None:
        limiting = min((ln for ln in lines if ln["units"] is not None), key=lambda ln: ln["units"])["label"]
    return {"units": units, "has_bom": bool(lines), "limiting": limiting, "lines": lines}


def product_availability(db: Session, product: Product, snap: Snapshot | None = None) -> dict:
    snap = snap or load_snapshot(db)
    active = [v for v in product.variants if v.active]
    if product.color_mode == "options" and active:
        per = {v.id: buildable(snap, product, v) for v in active}
        total = sum((r["units"] or 0) for r in per.values())
        return {"mode": "options", "variants": per, "units": total}
    r = buildable(snap, product, None)
    return {"mode": "single", **r}


def stock_for_woo(product: Product, result: dict) -> dict:
    """Map availability to Woo stock quantities, honouring the per-product cap."""
    cap = product.stock_cap or 10

    def clamp(r):
        if not r["has_bom"]:
            return cap      # no BOM yet: don't block sales, but the UI flags it
        return max(0, min(cap, r["units"] or 0))

    if result["mode"] == "options":
        return {str(vid): clamp(r) for vid, r in result["variants"].items()}
    return {"p": clamp(result)}


def all_products(db: Session, live_only=False):
    q = select(Product).options(selectinload(Product.variants), selectinload(Product.filaments),
                                selectinload(Product.parts), selectinload(Product.model))
    if live_only:
        q = q.where(Product.live.is_(True))
    return db.execute(q).scalars().all()


def out_of_supplies(db: Session) -> list[Product]:
    """The live products not one of which can be built from what is on hand."""
    snap, out = load_snapshot(db), []
    for p in all_products(db, live_only=True):
        a = product_availability(db, p, snap)
        if (a.get("units") or 0) == 0 and a.get("has_bom", True):
            out.append(p)
    return out


def _asked_for(db: Session, fil_req: dict, fil_info: dict) -> dict[str, list[dict]]:
    """What people put on the shopping list from an alert, by the list's filament keys: {key: [{index, for, by}]}. It
    joins the row of the same filament, or gets one of its own. Someone asked for it, so at least one spool is bought
    until it is taken off the list; the grams are the job's, which the queue counts."""
    from ..kv import setting
    out: dict[str, list[dict]] = {}
    for i, w in enumerate(setting(db, "filament_wanted") or []):
        need = FilamentNeed(w.get("material") or "PLA", w.get("name"), norm_hex(w.get("color")), w.get("filament_id"))
        key = need.key
        if key not in fil_info and need.color_hex:
            kinds = filament_kinds(need.material, need.color_name)
            key = next((k for k, n in fil_info.items() if norm_hex(n.color_hex) and same_material(need.material, n.material)
                        and hex_dist(need.color_hex, norm_hex(n.color_hex)) <= HEX_TOLERANCE
                        and filament_kinds(n.material, n.color_name) == kinds), key)
        fil_info.setdefault(key, need)
        fil_req.setdefault(key, 0.0)
        out.setdefault(key, []).append({"index": i, "for": w.get("for"), "by": w.get("by"), "grams": w.get("grams")})
    return out


def planner(db: Session, include: str = "live") -> dict:
    """Supplies needed to cover open orders, the print queue and each live product's target buffer, and the filament
    someone asked for."""
    snap = load_snapshot(db)
    products = all_products(db, live_only=(include == "live"))
    part_req: dict[int, float] = defaultdict(float)
    fil_req: dict[str, float] = defaultdict(float)
    fil_info: dict[str, FilamentNeed] = dict(snap.fil_needs)
    users: dict[str, set] = defaultdict(set)
    for p in products:
        variants = [v for v in p.variants if v.active] if p.color_mode == "options" else [None]
        for v in variants or [None]:
            for kind, ref, qty, label in unit_requirements(p, v):
                need = qty * (p.target_buffer or 0)
                if kind == "part":
                    part_req[ref] += need
                    users[f"part:{ref}"].add(p.sku)
                else:
                    fil_req[ref.key] += need
                    fil_info[ref.key] = ref
                    users[f"fil:{ref.key}"].add(v.sku if v else p.sku)
    for pid, q in snap.part_demand.items():
        part_req[pid] += q
    for k, q in snap.fil_demand.items():
        fil_req[k] += q
    # What waits in the print queue for no order (those are counted by their order), and what someone put on the list.
    from . import filament_stock
    grams, needs, jobs = filament_stock.queue_needs(db, orders=False)
    for k, g in grams.items():
        fil_req[k] += g
        fil_info.setdefault(k, needs[k])
        users[f"fil:{k}"].add(f"Print queue: {jobs[k][0]}{f' and {len(jobs[k]) - 1} more' if len(jobs[k]) > 1 else ''}" if jobs.get(k) else "Print queue")
    asked = _asked_for(db, fil_req, fil_info)

    parts_out = []
    low = {}            # at or under its "Low at": what brings it back over that, on top of the open orders
    for pid, pc in snap.parts.items():
        if pc.minimum_stock and pc.in_stock - pc.allocated - snap.part_demand.get(pid, 0) <= pc.minimum_stock:
            low[pid] = snap.part_demand.get(pid, 0) + pc.minimum_stock
            users[f"part:{pid}"].add(f"Low at {pc.minimum_stock:g}")
    for pid, req in sorted({**dict.fromkeys(low, 0.0), **part_req}.items()):
        pc = snap.parts.get(pid)
        on_hand = (pc.in_stock - pc.allocated) if pc else 0
        on_order = pc.on_order if pc else 0
        short = max(0.0, req - on_hand)
        if pid in low:
            short, req = max(short, low[pid] - on_hand, 1.0), max(req, low[pid])
        sup = (pc.suppliers or [None])[0] if pc and pc.suppliers else None
        pack = (sup or {}).get("pack_qty") or 1
        parts_out.append({"part_id": pid, "name": pc.name if pc else f"Part {pid}", "ipn": pc.ipn if pc else None,
                          "required": round(req, 2), "on_hand": round(on_hand, 2), "on_order": round(on_order, 2),
                          "short": round(short, 2), "buy_packs": math.ceil(max(0, short - on_order) / pack) if short else 0,
                          "supplier": sup, "used_by": sorted(users.get(f"part:{pid}", []))})

    cat = list(db.execute(select(FilamentCatalog)).scalars())
    fil_out = []
    for key, req in sorted(fil_req.items(), key=lambda kv: -kv[1]):
        need = fil_info.get(key)
        if not need:
            continue
        on_hand = snap.filament_on_hand(need)
        wanted = asked.get(key, [])
        short = max(0.0, req - on_hand)
        match = best_filament(need, cat)
        spool_g = (match.weight_g if match and match.weight_g else 1000)
        fil_out.append({"key": key, "label": need.label, "material": need.material, "color_name": need.color_name,
                        "color_hex": norm_hex(need.color_hex), "required_g": round(req), "on_hand_g": round(on_hand),
                        "short_g": round(short), "buy_spools": max(math.ceil(short / spool_g) if short else 0, 1 if wanted else 0),
                        "wanted": wanted,
                        "catalog": {"filament_id": match.filament_id, "vendor": match.vendor, "name": match.name,
                                    "material": match.material, "color_hex": norm_hex(match.color_hex), "url": match.url,
                                    "price": match.price} if match else None,
                        "shop": shop_of(match.url) if match else None, "any_color": not (need.color_hex or need.color_name),
                        "used_by": sorted(users.get(f"fil:{key}", []))})
    return {"parts": parts_out, "filament": fil_out}
