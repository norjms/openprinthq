"""Filament mapping: a waiting farm job whose filament doesn't match what is loaded, and the person's answer.

The farm engine decides what matches (its /filament-matching routes, docs/filament-matching.md there). When the
next job can't start because of filament, the engine marks it unmatched; the hub mirrors it as waiting_filament
and alerts (services/farm.py). The mapping screen (web and phone) shows what the job needs and what each printer
has loaded, and the person picks which loaded filament prints each of the model's filaments.

- Same printer model: the engine pins the job to the printer with that mapping and it starts, with the temperatures
  and speeds the file was sliced with. That holds for another material too: the person picked it, so it is said and
  never refused.
- A printer of another model, or another material when the person asks for a reslice: the hub reslices the model from
  its source for that printer with the loaded filaments (the plate reslicer's cache, keyed by the filaments), then
  swaps the file in and maps it. A reslice with warnings stops in Slicing review and alerts.
"""
from __future__ import annotations

import hashlib
import logging
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import FarmJob, Model, PlateSlice

log = logging.getLogger("hub.filament_mapping")


class MappingError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def farm_job(db: Session, ext_id) -> FarmJob | None:
    return db.execute(select(FarmJob).where(FarmJob.external_id == str(ext_id))).scalar()


def _group(material: str | None) -> str:
    from .slicing import material_type
    return material_type(material)


def options(db: Session, c, ext_id, all_printers: bool = False) -> dict:
    """The engine's options for the job, plus what the hub can do: reslice (a model with a source) and how far
    a reslice for this job has got."""
    out = dict(c.filament_options(ext_id, all_printers=all_printers) or {})
    fj = farm_job(db, ext_id)
    if fj is None:         # queued a moment ago: don't wait for the next sync to know its model
        from . import farm
        try:
            fj, _ = farm.upsert(db, ext_id, farm.fields_private(c.job_mirror(ext_id)))
        except Exception:  # noqa: BLE001 - it can still be mapped, only not resliced
            fj = None
    model = db.get(Model, fj.model_id) if fj and fj.model_id else None
    can, why = False, "this job isn't linked to a model in the hub, so it can't be resliced"
    if model:
        try:
            from . import slicing
            slicing.choose_sources(model)
            can, why = True, None
        except ValueError:
            why = "the model has no source file to reslice from"
    for p in out.get("printers") or []:
        reqs = {int(r.get("slot_id") or 0): r for r in out.get("requirements") or []}
        loaded = {t.get("global_tray_id"): t for t in p.get("loaded") or []}
        for s in p.get("slots") or []:
            tray = loaded.get(s.get("suggested"))
            req = reqs.get(int(s.get("slot_id") or 0))
            s["needs_reslice"] = bool(tray and req and _group(req.get("type")) != _group(tray.get("type")))
    st = (fj.plate_reslice or {}) if fj else {}
    out.update({
        "farm_job_id": fj.id if fj else None,
        "model_id": model.id if model else None,
        "model_name": model.name if model else None,
        "can_reslice": can,
        "reslice_unavailable": why,
        "reslice": st if st.get("kind") == "filament" else None,
    })
    return out


def plan(opts: dict, printer_id: int, slots: list[dict]) -> dict:
    """What each slot would print with, which of them in another material, and whether the file must be sliced again."""
    row = next((p for p in opts.get("printers") or [] if p.get("printer_id") == printer_id), None)
    if row is None:
        raise MappingError(404, "That printer can't take this job")
    reqs = {int(r.get("slot_id") or 0): r for r in opts.get("requirements") or []}
    loaded = {t.get("global_tray_id"): t for t in row.get("loaded") or []}
    chosen = {int(s["slot_id"]): int(s["global_tray_id"]) for s in slots}
    missing = [sid for sid in reqs if sid not in chosen]
    if missing:
        raise MappingError(400, f"Choose a loaded filament for filament {missing[0]}")
    used = [g for g in chosen.values() if g >= 0]
    if len(used) != len(set(used)):
        raise MappingError(400, "Each loaded filament can print one of the model's filaments")
    materials, reasons = [], []
    for sid in sorted(reqs):
        tray = loaded.get(chosen[sid])
        if tray is None:
            raise MappingError(400, f"Filament {sid}: that slot has nothing loaded on {row.get('name')}")
        req = reqs[sid]
        if _group(req.get("type")) != _group(tray.get("type")):
            reasons.append(f"filament {sid} prints in {tray.get('type')} instead of {req.get('type')}")
        materials.append({"slot_id": sid, "material": tray.get("type"), "color": tray.get("color")})
    if not row.get("same_model", True):
        reasons.append(f"{row.get('name')} is a {row.get('model')}, the file was sliced for "
                       f"{opts.get('sliced_for_model')}")
    return {"printer": row, "materials": materials, "other_model": not row.get("same_model", True), "why": reasons}


# How the engine and the printers number a loaded slot (utils/tray_ids.py there): by the AMS unit's type, an AMS HT by
# its own id, and every other unit four slots to a unit.
_UNIT_BASE = {5: 24, 6: 28, 7: 37}


def external_trays(status: dict) -> list[dict]:
    """The external spools a print can use. None with a Filament Track Switch: the printer can't print from its external
    holder while the switch is connected, though it still reports the filament last set there."""
    if (status.get("fila_switch") or {}).get("installed") is True:
        return []
    trays = status.get("vt_tray") or []
    return [trays] if isinstance(trays, dict) else trays


def spools(status: dict, unnamed: bool = False) -> dict[tuple[int, int], dict]:
    """What a printer has loaded, by (ams_id, tray_id) as /loaded names a slot: its global tray id and its material.
    unnamed: the external holders nobody has told the printer about too, without a material: it can't tell they are empty."""
    out = {}
    for unit in status.get("ams") or []:
        ams, kind = int(unit.get("id") or 0), unit.get("ams_type")
        for t in unit.get("tray") or []:
            slot = int(t.get("id") or 0)
            gid = ams if ams >= 128 else _UNIT_BASE[kind] + slot if kind in _UNIT_BASE else ams * 4 + slot
            if t.get("tray_type"):
                out[(ams, slot)] = {"gid": gid, "type": t["tray_type"]}
    for t in external_trays(status):
        gid = int(t.get("id") if t.get("id") is not None else 254)
        if t.get("tray_type") or unnamed:
            out[(255, gid - 254 if gid >= 254 else gid - 245)] = {"gid": gid, "type": t.get("tray_type") or ""}
    return out


def chosen(name: str, needs: list[dict], status: dict, slots: list[dict], picks: list[dict], tool_map: bool = False) -> list[int]:
    """The engine's ams_mapping for the spools someone picked before queueing: a loaded spool for each filament the plate
    uses, that reaches the nozzle the filament was sliced for. What the printer calls its material doesn't matter: the file
    sets the temperatures, and the app said so at the pick. Filaments may share a spool, as in OrcaSlicer. On a printer with several toolheads (`tool_map` in /loaded) the numbers are toolheads."""
    have, reach = spools(status, unnamed=True), {(s.get("ams_id"), s.get("tray_id")): s.get("extruders") or [] for s in slots}
    heads = {(s["ams_id"], s["tray_id"]): s for s in slots if s.get("ams_type") == "Toolhead"}
    for at, s in heads.items():
        kind = (s.get("live") or {}).get("tray_type") or (None if s.get("live") else (s.get("assignment") or {}).get("material"))
        reach.pop(at)                            # which toolhead prints it is what is being picked
        have.pop(at, None)
        if kind or not s.get("live") or s["live"].get("exists"):     # filament nobody has named, or no word of any
            have[at] = {"gid": at[1], "type": kind or ""}
    picked = {p["slot"]: (p["ams_id"], p["tray_id"]) for p in picks}
    needs = {int(n["slot_id"]): n for n in needs if n.get("slot_id")}
    if not needs:
        raise MappingError(409, "The file doesn't say which filaments it uses, so none can be picked for it")
    missing = [n.get("type") or f"filament {sid}" for sid, n in needs.items() if sid not in picked]
    if missing:
        raise MappingError(400, f"Pick a loaded spool for the {missing[0]}")
    if heads and not tool_map and any(picked[sid] in heads and picked[sid][1] != sid - 1 for sid in needs):
        raise MappingError(409, f"{name} prints each filament on the toolhead it was sliced for")
    mapping = [-1] * max(needs)
    for sid, need in needs.items():
        spool = have.get(picked[sid])
        if not spool and picked[sid][0] == 255 and (status.get("fila_switch") or {}).get("installed") is True:
            raise MappingError(409, f"{name} can't print from its external spool while the Filament Track Switch is connected. "
                                    "Pick a spool in an AMS")
        if not spool:
            raise MappingError(409, f"{name} no longer has the spool picked for the {need.get('type')} loaded")
        nozzles = reach.get(picked[sid])
        if nozzles and need.get("nozzle_id") is not None and need["nozzle_id"] not in nozzles:
            raise MappingError(409, f"The spool picked for the {need.get('type')} doesn't reach the nozzle it was sliced for")
        mapping[sid - 1] = spool["gid"]
    return mapping


def nozzle_problem(name: str, needs: list[dict], hardware: dict, size: float | None = None) -> str | None:
    """Why a printer can't print a file with the nozzles it holds, or None. Each filament's group says the nozzle it was
    sliced for, and `size` the file's, which counts where there are no groups and the printer has one nozzle. A rack holds
    more nozzles for its side, and every group takes one of its own. A nozzle the printer didn't report is not judged."""
    sides = {n.get("extruder_index"): n for n in hardware.get("nozzles") or [] if n.get("source") != "default"}
    rack = [n for n in hardware.get("rack") or [] if n.get("diameter_mm")]
    taken, done = [], set()
    for need in needs:
        group, side = need.get("group") or {}, need.get("nozzle_id")
        if side is None:                          # a plate that takes several nozzles off a rack doesn't name the side
            side = 1 if group and not group.get("on_rack") else 0
        if not group and (size is None or len(hardware.get("nozzles") or []) != 1):
            continue
        if side not in sides or (group and need.get("group_id") in done):
            continue
        done.add(need.get("group_id"))
        want, flow = float(group.get("nozzle_diameter") or size or 0), (group.get("volume_type") or "").lower()
        holds = [sides[side]] + (rack if group.get("on_rack") else [])
        fits = [n for n in holds if abs((n.get("diameter_mm") or 0) - want) < 0.05 and not any(n is t for t in taken)
                and (not flow or (n.get("volume_type") or "").lower() == flow)]
        if want and not fits:
            words = f"{want:g} mm" + (f" {flow}" if flow and flow != "standard" else "" if not flow else " standard flow")
            where = "" if len(sides) < 2 else " on the left" if side == 1 else " on the right" + (" or in its rack" if rack else "")
            free = "free " if any(abs((n.get("diameter_mm") or 0) - want) < 0.05 for n in taken) else ""
            return f"{name} has no {free}{words} nozzle{where}, which the {need.get('type') or 'filament'} was sliced for"
        if fits and group.get("on_rack"):
            taken.append(fits[0])
    return None


def apply(db: Session, c, ext_id, printer_id: int, slots: list[dict], remember: bool, actor: str,
          reslice: bool | None = None) -> dict:
    """Map the job's filaments to a printer: start it, or reslice first. Another printer model needs that; for another
    material it is the person's choice (reslice), and without one it is resliced where it can be."""
    from ..jobs import enqueue, event
    opts = options(db, c, ext_id, all_printers=True)
    if opts.get("status") not in (None, "pending"):
        raise MappingError(400, "This job is no longer waiting")
    p = plan(opts, printer_id, slots)
    name = opts.get("job_name") or f"job {ext_id}"
    pname = p["printer"].get("name")
    fj = farm_job(db, ext_id)
    first = p["other_model"] or bool(p["why"] and (bool(opts.get("can_reslice") and fj) if reslice is None else reslice))
    if not first:
        c.filament_map(ext_id, printer_id, slots, remember=remember, by=actor)
        _release(c, fj)
        if fj:
            fj.printer_name = pname
            fj.plate_reslice = {"state": "mapped", "kind": "filament", "at": _now(), "printer": pname}
        event(db, "farm", f"{name}: filament mapped on {pname}" + (f" as sliced ({'; '.join(p['why'])})" if p["why"] else ""), actor=actor)
        db.flush()
        return {"ok": True, "started": True, "reslice": False, "printer": pname, "why": p["why"]}
    if not opts.get("can_reslice") or not fj:
        raise MappingError(409, "This mapping needs the file sliced again, and " + (opts.get("reslice_unavailable") or
                                                                                   "the job isn't in the hub"))
    from .plate_reslice import profile_for
    prof = profile_for(db, pname)
    if not prof:
        raise MappingError(409, f"{pname} has no printer profile in the hub, so the job can't be resliced for it")
    enqueue(db, "farm.filament_reslice", ref=f"farmjob:{fj.id}:filament",
            payload={"farm_job_id": fj.id, "profile_id": prof.id, "printer_id": printer_id, "printer_name": pname,
                     "slots": [{"slot_id": int(s["slot_id"]), "global_tray_id": int(s["global_tray_id"])}
                               for s in slots],
                     "materials": p["materials"], "remember": bool(remember), "actor": actor})
    fj.plate_reslice = {"state": "slicing", "kind": "filament", "at": _now(), "printer": pname,
                        "msg": "reslicing: " + "; ".join(p["why"])}
    event(db, "farm", f"{name}: reslicing for {pname} ({'; '.join(p['why'])})", actor=actor)
    db.flush()
    return {"ok": True, "started": False, "reslice": True, "printer": pname, "why": p["why"]}


def _release(c, fj: FarmJob | None) -> None:
    """A held job starts once somebody has mapped it: that is what they asked for."""
    if fj and fj.status in ("held", "waiting_filament"):       # a held job short of filament is mirrored as waiting for it
        c.release_job(fj.external_id)
        fj.status = "queued"


def _key(bed: str | None, materials: list[dict]) -> str:
    sig = hashlib.sha256(repr([(m["material"], m["color"]) for m in materials]).encode()).hexdigest()[:10]
    return f"{(bed or 'std')[:28]}#{sig}"


def run_reslice(db: Session, payload: dict) -> dict:
    """The farm.filament_reslice task: slice for the printer with the loaded filaments, approve when clean,
    swap the file in and map it."""
    from ..clients import farm
    from ..models import PrinterProfile
    from . import slicing
    from .alerts import notify
    from .plate_reslice import approve, pick_file
    from .shop import ensure_farm_file
    fj = db.get(FarmJob, int(payload["farm_job_id"]))
    prof = db.get(PrinterProfile, int(payload["profile_id"]))
    if not fj or not prof or fj.status not in ("queued", "assigned", "waiting_filament", "held"):
        return {"skipped": "job no longer waiting"}
    model = db.get(Model, fj.model_id) if fj.model_id else None
    if not model:
        return {"skipped": "no model"}
    materials = payload.get("materials") or []
    key = _key(prof.bed_type, materials)
    ps = db.execute(select(PlateSlice).where(PlateSlice.model_id == model.id, PlateSlice.profile_id == prof.id,
                                             PlateSlice.plate == key)).scalar()
    if not ps:
        ps = PlateSlice(model_id=model.id, profile_id=prof.id, plate=key, state="queued")
        db.add(ps)
        db.flush()
    opts = {"filament_materials": [{"material": m["material"], "color": m["color"]} for m in materials]}
    if prof.bed_type:
        opts["bed_type"] = prof.bed_type
    printer = payload.get("printer_name") or prof.name
    try:
        slicing._slice_into(db, model, prof, ps, opts, "filament mapping")  # noqa: SLF001
    except ValueError as e:
        ps.state, ps.error = "failed", str(e)[:4000]
        fj.plate_reslice = {"state": "failed", "kind": "filament", "at": _now(), "printer": printer,
                            "plate_slice_id": ps.id, "msg": f"reslice failed: {str(e)[:300]}"}
        notify(db, "waiting_filament", f"Reslice failed: {fj.name}", str(e)[:300],
               link=_link(fj), ref=f"alert:fr:{fj.id}:{ps.id}")
        db.flush()
        return {"failed": str(e)[:300]}
    if ps.problems:
        msg = "; ".join(p.get("msg", "") for p in ps.problems)
        fj.plate_reslice = {"state": "review", "kind": "filament", "at": _now(), "printer": printer,
                            "plate_slice_id": ps.id, "msg": f"reslice needs review: {msg}"}
        notify(db, "waiting_filament", f"Reslice needs review: {fj.name}", msg[:300], link=_link(fj),
               ref=f"alert:fr:{fj.id}:{ps.id}")
        db.flush()
        return {"review": ps.id, "problems": ps.problems}
    approve(db, ps, "auto-approve (no problems)")
    f = pick_file(db, fj, ps)
    if not f:
        fj.plate_reslice = {"state": "failed", "kind": "filament", "at": _now(), "printer": printer,
                            "msg": "the reslice made no file for this job's plate"}
        db.flush()
        return {"failed": "no file"}
    ref = ensure_farm_file(f)
    farm().filament_map(fj.external_id, int(payload["printer_id"]), payload.get("slots") or [],
                        remember=bool(payload.get("remember")), file_ref=ref, by=payload.get("actor"))
    _release(farm(), fj)
    fj.file_ref = str(ref)
    fj.printer_name = printer
    fj.plate_reslice = {"state": "mapped", "kind": "filament", "at": _now(), "printer": printer,
                        "plate_slice_id": ps.id, "msg": f"resliced for {printer} with the loaded filament"}
    from ..jobs import event
    event(db, f"farmjob:{fj.id}", f"{fj.name or fj.external_id}: resliced for {printer} with the loaded filament")
    db.flush()
    return {"plate_slice_id": ps.id, "file_ref": ref, "mapped": True}


def _link(fj: FarmJob) -> str:
    from ..config import settings
    return settings().public_url.rstrip("/") + f"/farm/jobs/{fj.external_id}/filament"
