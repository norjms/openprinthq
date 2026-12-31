"""Index of OrcaSlicer's own presets, read from the JSON files the release ships (resources/profiles)."""
import json
import os
from functools import lru_cache
from pathlib import Path

SRC = Path(os.environ.get("PROFILE_SRC", "/app/squashfs-root/resources/profiles"))
KINDS = {"machine": "machine_list", "process": "process_list", "filament": "filament_list"}
KEEP = {
    "machine": ["printer_model", "nozzle_diameter", "printer_variant", "default_print_profile", "default_filament_profile",
                "printable_area", "printable_height", "extruder_type", "printer_technology", "gcode_flavor", "binary_gcode"],
    "process": ["layer_height", "wall_loops", "sparse_infill_density", "sparse_infill_pattern", "enable_support",
                "top_shell_layers", "bottom_shell_layers"],
    "filament": ["filament_type", "filament_vendor", "filament_colour", "filament_density", "nozzle_temperature",
                 "filament_cost", "filament_diameter"],
}


def _read(p: Path) -> dict:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {}


@lru_cache(maxsize=1)
def index() -> dict:
    """{kind: {name: {"vendor", "path", "raw"}}} over every vendor manifest."""
    out = {k: {} for k in KINDS}
    for man_path in sorted(SRC.glob("*.json")):
        man = _read(man_path)
        vendor = man_path.stem
        if not man or not (SRC / vendor).is_dir():
            continue
        for kind, key in KINDS.items():
            for e in man.get(key, []) or []:
                p = SRC / vendor / e.get("sub_path", "")
                raw = _read(p)
                name = raw.get("name") or e.get("name")
                if name and name not in out[kind]:
                    out[kind][name] = {"vendor": vendor, "path": str(p), "raw": raw}
    return out


def resolve(kind: str, name: str, depth: int = 0) -> dict:
    """Merge the inherits chain into one flat dict (child wins)."""
    e = index()[kind].get(name)
    if not e or depth > 20:
        return {}
    raw = dict(e["raw"])
    parent = raw.get("inherits")
    base = resolve(kind, parent, depth + 1) if parent else {}
    merged = {**base, **raw}
    merged["_vendor"] = e["vendor"]
    return merged


def _first(v):
    return v[0] if isinstance(v, list) and v else v


def visible(kind: str) -> list[str]:
    return [n for n, e in index()[kind].items() if str(e["raw"].get("instantiation", "true")).lower() == "true"]


def machine_summary(name: str) -> dict:
    r = resolve("machine", name)
    return {"name": name, "vendor": r.get("_vendor"), "model": r.get("printer_model"),
            "nozzle": _first(r.get("nozzle_diameter")), "variant": r.get("printer_variant"),
            "default_process": r.get("default_print_profile"),
            "default_filament": _first(r.get("default_filament_profile")),
            "extruders": len(r.get("nozzle_diameter") or []) or 1,
            "height": r.get("printable_height"), "flavor": r.get("gcode_flavor"), "binary_gcode": r.get("binary_gcode")}


LIBRARY_VENDORS = {"OrcaFilamentLibrary"}


def compatible(kind: str, preset_name: str, machine: str) -> bool:
    """Mirror OrcaSlicer: a vendor's process/filament presets serve that vendor's printers (plus the shared
    filament library), narrowed by compatible_printers or the parts of compatible_printers_condition we can read.
    Anything we cannot evaluate counts as not compatible, so nothing from another printer family slips in."""
    import re
    r = resolve(kind, preset_name)
    m = resolve("machine", machine)
    if r.get("_vendor") != m.get("_vendor") and r.get("_vendor") not in LIBRARY_VENDORS:
        return False
    cp = r.get("compatible_printers")
    if isinstance(cp, list) and cp:
        return machine in cp
    cond = (r.get("compatible_printers_condition") or "").strip()
    if not cond:
        return True
    model = m.get("printer_model") or ""
    nozzle = str(_first(m.get("nozzle_diameter")) or "")
    understood = False
    ok = True
    if "printer_model" in cond:
        understood = True
        ok = f'"{model}"' in cond or f"'{model}'" in cond
    nums = re.findall(r"nozzle_diameter\[0\]\s*==\s*([0-9.]+)", cond)
    if nums and nozzle:
        understood = True
        ok = ok and any(abs(float(n) - float(nozzle)) < 1e-6 for n in nums)
    notes = re.findall(r"printer_notes\s*=~\s*/([^/]+)/", cond)
    if notes:
        understood = True
        pn = m.get("printer_notes") or ""
        pn = "\n".join(pn) if isinstance(pn, list) else str(pn)
        try:
            ok = ok and all(re.search(rx, pn) for rx in notes)
        except re.error:
            return False
    return ok if understood else False


def for_machine(kind: str, machine: str, filament_type: str | None = None) -> list[dict]:
    out = []
    for n in visible(kind):
        if not compatible(kind, n, machine):
            continue
        r = resolve(kind, n)
        if kind == "filament" and filament_type and (_first(r.get("filament_type")) or "").upper() != filament_type.upper():
            continue
        item = {"name": n, "vendor": r.get("_vendor")}
        for k in KEEP[kind]:
            if k in r:
                item[k] = _first(r[k]) if k not in ("printable_area",) else r[k]
        if kind == "process" and not item.get("layer_height"):
            import re
            mm = re.match(r"\s*([0-9.]+)\s*mm", n)
            if mm:
                item["layer_height"] = mm.group(1)
        out.append(item)
    if kind == "process":
        def lh(x):
            try:
                return float(x.get("layer_height") or 0)
            except ValueError:
                return 0.0
        out.sort(key=lambda x: (lh(x), x["name"]))
    else:
        out.sort(key=lambda x: x["name"])
    return out


def pick_filament(machine: str, material: str, prefer_generic: bool = False) -> str | None:
    """Best filament preset for a material on a machine: the machine's default when it matches, else a vendor
    preset of that type, else a Generic one."""
    m = machine_summary(machine)
    cands = for_machine("filament", machine, material)
    if not cands:
        return None
    names = [c["name"] for c in cands]
    default = m.get("default_filament")
    if default in names and not prefer_generic:
        return default
    generic = [n for n in names if n.lower().startswith("generic")]
    vendor_own = [n for n in names if not n.lower().startswith("generic")]
    order = (generic + vendor_own) if prefer_generic else (vendor_own + generic)
    # shortest name is usually the plain "Basic" variant of a material
    return sorted(order[:40], key=len)[0] if order else names[0]


def pick_process(machine: str, layer_height: float | None = None) -> str | None:
    procs = for_machine("process", machine)
    if not procs:
        return None
    default = machine_summary(machine).get("default_process")
    if layer_height is None and default and any(p["name"] == default for p in procs):
        return default
    target = layer_height or 0.2

    def score(p):
        try:
            lh = float(p.get("layer_height") or 0)
        except ValueError:
            lh = 0
        name = p["name"].lower()
        return (abs(lh - target), 0 if "standard" in name else 1 if "quality" in name else 2, len(name))
    return sorted(procs, key=score)[0]["name"]


def default_bed_type(machine: str) -> str | None:
    """The build plate a printer ships with ("Textured PEI Plate" on the H2D). Set on the printer model file
    (machine_model_list), not on the printer presets, so it is looked up by the preset's printer_model."""
    r = resolve("machine", machine)
    if r.get("default_bed_type"):
        return r["default_bed_type"]
    model, vendor = r.get("printer_model"), r.get("_vendor")
    if not model or not vendor:
        return None
    man = _read(SRC / f"{vendor}.json")
    for e in man.get("machine_model_list", []) or []:
        if e.get("name") == model:
            return _read(SRC / vendor / e.get("sub_path", "")).get("default_bed_type")
    return None
