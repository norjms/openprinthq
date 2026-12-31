"""What the phone app shows on a printer's Controls page (routers/mobile_farm.py): the farm's live status of one printer
turned into rows with what can be set and what cannot. Nothing here talks to a printer.

The rules are the farm page's own (farm/web PrinterControlPanel.svelte, filamentSlots.js, CalibrationModal.svelte).
"""

SPEEDS = ((1, "Silent"), (2, "Standard"), (3, "Sport"), (4, "Ludicrous"))
IN_PRINT = {"RUNNING", "PREPARE", "SLICING", "PAUSE", "PRINTING", "PAUSED", "HEATING"}
AIR_MODELS = {"P2S", "X2D", "H2C", "H2D", "H2DPRO", "H2S", "H3C", "N7", "N6", "O1C", "O1C2", "O1D", "O1E", "O2D", "O1S", "N10"}
AIR = {0: "cooling", 1: "heating"}
MAX_NOZZLE, MAX_BED, MAX_CHAMBER = 320, 140, 65
MIN_EXTRUDE = 170         # below this, filament is pushed against a cold nozzle
LETTERS = "ABCDEFGH"
ROUTINES = (
    ("bed_leveling", "Bed leveling", "Probes the bed again. Run it after moving the printer or changing the plate."),
    ("vibration", "Vibration compensation", "Measures how the printer shakes. It is loud for a few minutes."),
    ("motor_noise", "Motor noise", "Tunes the motors to run quieter."),
    ("nozzle_offset", "Nozzle offset", "Measures the distance between the two nozzles."),
    ("high_temp_heatbed", "High-temperature bed", "Extra bed calibration for hot plates."),
)
# The farm's own presets (temperature and hours) for an AMS 2 Pro and an AMS HT.
DRY = {"PLA": (45, 45, 12, 12), "PETG": (65, 65, 12, 12), "TPU": (65, 75, 12, 18), "ABS": (65, 80, 12, 8), "ASA": (65, 80, 12, 8),
       "PA": (65, 85, 12, 12), "PC": (65, 80, 12, 8), "PVA": (65, 85, 12, 18)}
DRY_MIN, DRY_MAX, DRY_MAX_HT = 45, 65, 85
CANNOT_DRY = {1: "Too many units are drying, or it needs its external power supply", 2: "The AMS is busy",
              3: "Filament sits at the AMS outlet: unload it first", 5: "Not while the printer is in 2D mode",
              7: "The AMS is updating its firmware", 8: "Plug in the AMS power adapter to dry"}
UNSIGNED = ("This printer is not in Developer Mode and the hub can't sign commands for it, so it ignores moves, "
            "temperatures and prints sent from here.")


def num(v):
    if v is None or isinstance(v, bool) or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def whole(v):
    n = num(v)
    return None if n is None else int(round(n))


def color(c) -> str | None:
    s = str(c or "").lstrip("#")
    if len(s) not in (6, 8) or any(x not in "0123456789abcdefABCDEF" for x in s) or (len(s) == 8 and s[6:] == "00"):
        return None
    return "#" + s[:6].upper()


def family(p: dict) -> str:
    return str(p.get("connection_type") or "bambu").lower()


def in_print(s: dict) -> bool:
    """A job is on the printer, paused ones included."""
    return bool(s.get("connected")) and str(s.get("state") or "").upper() in IN_PRINT


def can(p: dict, what: str) -> bool:
    return bool((p.get("controls") or {}).get(what, True))


def dual(p: dict, s: dict) -> bool:
    return family(p) == "bambu" and int(p.get("nozzle_count") or 1) > 1 and (s.get("temperatures") or {}).get("nozzle_2") is not None


# ---------------------------------------------------------------- temperatures, fans, air

def temps(p: dict, s: dict) -> list[dict]:
    """Every heater, in the farm page's order. Bambu's right nozzle is the farm's nozzle 0 and reads as nozzle_2."""
    t = s.get("temperatures") or {}
    may = can(p, "temperature")
    out = []

    def row(key, label, now, target, top, settable=True):
        if now is None and target is None:
            return
        out.append({"key": key, "label": label, "now": whole(now), "target": whole(target) or 0, "max": top, "can_set": bool(may and settable)})

    tools = (s.get("klipper_controls") or {}).get("extruders") or []
    if len(tools) > 1:
        for i in range(len(tools)):
            row(f"nozzle:{i}", f"Tool {i + 1}", t.get("nozzle" if i == 0 else f"tool{i}"), t.get("nozzle_target" if i == 0 else f"tool{i}_target"), MAX_NOZZLE)
    elif dual(p, s):
        row("nozzle:1", "Left nozzle", t.get("nozzle"), t.get("nozzle_target"), MAX_NOZZLE)
        row("nozzle:0", "Right nozzle", t.get("nozzle_2"), t.get("nozzle_2_target"), MAX_NOZZLE)
    else:
        row("nozzle:0", "Nozzle", t.get("nozzle"), t.get("nozzle_target"), MAX_NOZZLE)
    row("bed", "Bed", t.get("bed"), t.get("bed_target"), MAX_BED)
    row("chamber", "Chamber", t.get("chamber"), t.get("chamber_target"), MAX_CHAMBER, bool(s.get("supports_chamber_heater")))
    return out


def fans(p: dict, s: dict) -> list[dict]:
    if family(p) != "bambu":
        return []
    names = (("part", "Part cooling", "cooling_fan_speed"), ("aux", "Auxiliary", "big_fan1_speed"),
             ("aux2", "Second auxiliary", "left_aux_fan_speed"), ("chamber", "Chamber", "big_fan2_speed"))
    return [{"key": k, "label": label, "percent": max(0, min(100, whole(s.get(f))))} for k, label, f in names if num(s.get(f)) is not None]


def speed(p: dict, s: dict) -> dict | None:
    if family(p) != "bambu" or not in_print(s):
        return None
    return {"level": whole(s.get("speed_level")) or 2, "levels": [{"level": n, "name": name} for n, name in SPEEDS]}


def air(p: dict, s: dict) -> str | None:
    model = str(p.get("model") or "").upper().replace(" ", "")
    return AIR.get(whole(s.get("airduct_mode"))) if family(p) == "bambu" and model in AIR_MODELS else None


# ---------------------------------------------------------------- filament

def ams_type(unit: int, said) -> int:
    n = whole(said)
    if 128 <= unit <= 135:
        return 4
    if n and 0 < n <= 7:
        return n
    return 4 if unit >= 128 else {32: 6, 33: 7}.get(unit, 1)        # the H3C's and the P3C's own unit


def tray_id(unit: int, slot: int, said=None) -> int:
    """The number the farm loads a slot by (Bambu Studio's numbering)."""
    kind = ams_type(unit, said)
    base = {5: 24, 6: 28, 7: 37}.get(kind)
    return unit if kind == 4 else base + slot if base is not None else unit * 4 + slot


def _vt(s: dict) -> list[dict]:
    v = s.get("vt_tray")
    return v if isinstance(v, list) else [v] if v else []


def rack(s: dict) -> bool:
    """An H3C or P3C: one spool holder per hotend, numbered 247 to 255."""
    return any(ams_type(whole(u.get("id")) or 0, u.get("ams_type")) in (6, 7) for u in s.get("ams") or []) or \
        any(247 <= (whole(t.get("id")) or 0) < 254 for t in _vt(s))


def _slot(t: dict, tray: int, label: str, now: int | None, by_hand: bool = False) -> dict:
    left = whole(t.get("remain"))
    kind = str(t.get("tray_type") or "")
    return {"tray": tray, "label": label, "material": kind or None, "name": t.get("tray_sub_brands") or kind or None, "color": color(t.get("tray_color")),
            "percent": left if left and left > 0 else None, "loaded": bool(kind) and now == tray, "by_hand": by_hand}


def _dryer(s: dict, u: dict, kind: int, slots: list[dict]) -> dict | None:
    if not s.get("supports_drying") or not (u.get("is_ams_ht") or kind in (4, 6) or str(u.get("module_type") or "").lower() in ("n3f", "n3s")):
        return None
    on = bool(whole(u.get("dry_status")))
    ht = kind == 4
    held = [x["material"].upper().split("-")[0].split(" ")[0] for x in slots if x["material"]]
    plan = [(m, DRY[m]) for m in held if m in DRY]
    # The coolest of what is in there: a PLA spool softens at PETG's temperature.
    name, best = min(plan, key=lambda x: x[1][1 if ht else 0]) if plan else ("PLA", DRY["PLA"])
    why = next((CANNOT_DRY[c] for c in (1, 8, 3, 2, 5, 7) if c in (u.get("dry_sf_reason") or [])), None)
    if not on and why is None and in_print(s) and not s.get("supports_drying_while_printing"):
        why = "This printer dries only when it is not printing"
    return {"on": on, "minutes_left": whole(u.get("dry_time")) if on else None, "filament": (u.get("dry_filament") or None) if on else None,
            "target": whole(u.get("dry_target_temp")) if on else None, "blocked": None if on else why,
            "suggest": {"filament": name, "temp": best[1 if ht else 0], "hours": best[3 if ht else 2]},
            "min": DRY_MIN, "max": DRY_MAX_HT if ht else DRY_MAX}


def filament(p: dict, s: dict) -> dict:
    """The AMS units with their slots, and the spool holders outside them. `by_hand`: the printer can't pull this one in by itself
    (an AMS-B, or a holder of an H3C or P3C), so there is nothing to load or unload over the network."""
    now, units, outside = whole(s.get("tray_now")), [], []
    if family(p) != "bambu":
        return {"units": [], "outside": [], "can_load": False, "loaded": None}
    for i, u in enumerate(s.get("ams") or []):
        unit = whole(u.get("id"))
        unit = i if unit is None else unit
        kind = ams_type(unit, u.get("ams_type"))
        # The letter goes by the unit's own number, as on the printer's screen: units 0 and 2 are AMS A and AMS C.
        at = 0 if kind in (6, 7) else unit - 128 if unit >= 128 else unit
        letter = LETTERS[at] if at < len(LETTERS) else str(at + 1)
        slots = []
        for j, t in enumerate(u.get("tray") or []):
            n = whole(t.get("id"))
            n = j if n is None else n
            slots.append(_slot(t, tray_id(unit, n, u.get("ams_type")), f"HT-{letter}" if kind == 4 else f"{letter}{n + 1}", now, kind == 7))
        units.append({"id": unit, "label": {4: f"AMS HT {letter}", 6: "AMS 3H", 7: "AMS-B"}.get(kind, f"AMS {letter}"), "humidity": whole(u.get("humidity")),
                      "temp": num(u.get("temp")), "slots": slots, "dry": _dryer(s, u, kind, slots)})
    if rack(s):
        for t in sorted(_vt(s), key=lambda x: -(whole(x.get("id")) or 0)):
            n = whole(t.get("id")) or 0
            if 247 <= n <= 255 and t.get("tray_type"):          # 255 also means nothing is loaded, so it is never "loaded"
                outside.append(_slot(t, n, f"Hotend {256 - n}", now if now != 255 else None, True))
    else:
        two = dual(p, s)
        for i, t in enumerate(_vt(s)[:2]):
            outside.append(_slot(t, 254 + i, ("Outside, left" if i == 0 else "Outside, right") if two else "Outside", now))
    inside = [x for u in units for x in u["slots"]]
    loaded = next((x["label"] for x in inside + outside if x["loaded"]), None)
    return {"units": units, "outside": [x for x in outside if x["material"]], "loaded": loaded, "can_load": bool(inside or outside)}


def tray_ids(p: dict, s: dict) -> dict[int, dict]:
    f = filament(p, s)
    return {x["tray"]: x for x in [y for u in f["units"] for y in u["slots"]] + f["outside"]}


# ---------------------------------------------------------------- movement

def motion(p: dict, s: dict) -> dict:
    bambu = family(p) == "bambu"
    moves = can(p, "gcode") and can(p, "home")
    keep = [{"key": k, "name": name, "about": about} for k, name, about in ROUTINES
            if (k != "nozzle_offset" or dual(p, s)) and (k != "high_temp_heatbed" or s.get("supports_chamber_heater"))]
    return {"home": can(p, "home"), "move": moves, "extrude": moves, "calibrate": keep if bambu else [], "xy": [1, 10], "z": [1, 10], "extrude_mm": [5, 10, 25],
            "sides": [{"index": 1, "name": "Left"}, {"index": 0, "name": "Right"}] if dual(p, s) else [], "side": whole(s.get("active_extruder")) if dual(p, s) else None}


def nozzle_temp(p: dict, s: dict, side: int | None = None) -> int:
    t = s.get("temperatures") or {}
    if dual(p, s):
        side = whole(s.get("active_extruder")) if side is None else side
        return whole(t.get("nozzle" if side == 1 else "nozzle_2")) or 0
    return whole(t.get("nozzle")) or 0


def hotends(s: dict) -> list[dict]:
    """The hotends in an H3C's or P3C's rack, for the question which one to pick up before homing."""
    out = []
    for n in s.get("nozzle_rack") or []:
        at = whole(n.get("addr_id"))
        if at is None or at < 0 or not n.get("nozzle_diameter") or any(x["hotend"] == at for x in out):
            continue
        out.append({"hotend": at, "name": f"Hotend {at + 1}", "nozzle": f"{n['nozzle_diameter']} mm", "color": color(n.get("filament_color"))})
    return sorted(out, key=lambda x: x["hotend"])


# ---------------------------------------------------------------- the plate's objects

def objects(answer: dict) -> dict:
    """What is on the plate, with places from 0 to 1 (left to right, front to back) for drawing it."""
    rows = [o for o in answer.get("objects") or [] if o.get("id") is not None]
    at = [(num(o.get("x")), num(o.get("y"))) for o in rows]
    box = [num(v) for v in answer.get("bbox_all") or []]
    known = [(x, y) for x, y in at if x is not None and y is not None]
    if len(box) == 4 and None not in box and box[2] > box[0] and box[3] > box[1]:
        x0, y0, x1, y1 = box
    elif len(known) > 1:
        x0, x1 = min(x for x, _ in known), max(x for x, _ in known)
        y0, y1 = min(y for _, y in known), max(y for _, y in known)
    else:
        x0 = y0 = 0.0
        x1 = y1 = 0.0

    def rel(v, a, b):
        return round(max(0.0, min(1.0, (v - a) / (b - a))), 4) if v is not None and b > a else 0.5 if v is not None else None

    out = [{"id": o["id"], "name": o.get("name") or f"Object {o['id']}", "skipped": bool(o.get("skipped")),
            "x": rel(x, x0, x1), "y": rel(y, y0, y1)} for o, (x, y) in zip(rows, at)]
    ratio = (x1 - x0) / (y1 - y0) if x1 > x0 and y1 > y0 else 1.0
    return {"objects": out, "printing": bool(answer.get("is_printing")), "ratio": round(max(0.4, min(2.5, ratio)), 3)}
