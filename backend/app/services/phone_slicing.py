"""What the phone app offers when it slices a library file: the farm's printers, the processes and filaments that fit
the one chosen, and the best starting choice for each (docs/mobile-api.md, Library and slicing).

The same rules as the farm's own Slice dialog (farm/web/src/lib/slice.js), worked out here so the phone only draws the
answer and sends back what the person picked:

- The printers are the farm's own, each as the OrcaSlicer printer it is, moved to the nozzle it reports.
- The presets are the engine's listing: OrcaSlicer's own ("standard") and the person's (Orca Cloud, Bambu Cloud,
  imported), only those that fit the printer.
- Each filament the plate uses is mapped to a filament loaded in the printer, and its preset follows from that slot.
  A printer that does not say what it has loaded gets a preset per filament instead.
"""
import math
import re

TIERS = ("orca_cloud", "cloud", "local", "standard")
PRESET_SUFFIX = " - OpenPrintHQ Farm"       # the person's own OrcaSlicer printer for a farm printer

# OrcaSlicer's own printer for a farm printer (farm/control-plane/src/orcaslicer.js keeps the same table).
BAMBU = {"H2D": "Bambu Lab H2D", "H2D PRO": "Bambu Lab H2D Pro", "H2C": "Bambu Lab H2C", "H2S": "Bambu Lab H2S",
         "X1C": "Bambu Lab X1 Carbon", "X1 CARBON": "Bambu Lab X1 Carbon", "X1E": "Bambu Lab X1E", "X1": "Bambu Lab X1",
         "P1S": "Bambu Lab P1S", "P1P": "Bambu Lab P1P", "P2S": "Bambu Lab P2S", "A1": "Bambu Lab A1",
         "A1 MINI": "Bambu Lab A1 mini", "H3C": "Bambu Lab H3C", "X2D": "Bambu Lab X2D", "A2L": "Bambu Lab A2L"}
BAMBU_CODES = {"O1D": "H2D", "O1E": "H2D PRO", "O2D": "H2D PRO", "O1C": "H2C", "O1C2": "H2C", "O1S": "H2S", "C11": "P1P",
               "C12": "P1S", "C13": "X1E", "BL-P001": "X1C", "BL-P002": "X1", "N6": "X2D", "N7": "P2S", "N9": "A2L", "N10": "H3C", "A11": "A1", "A12": "A1 MINI", "N1": "A1 MINI", "N2S": "A1",
               "A04": "A1 MINI"}
OTHERS = ((r"\bMK4S\b", "Prusa MK4S 0.4 nozzle"), (r"\bMK4\b", "Prusa MK4 0.4 nozzle"),
          (r"\bMK3\.5S?\b", "Prusa MK3.5 0.4 nozzle"), (r"\bMK3S\+?(?![\w.])", "Prusa MK3S 0.4 nozzle"),
          (r"\bcore\s*one\s*(?:l\b|\+\s*l\b)", "Prusa CORE One L 0.4 nozzle"), (r"\bcore\s*one\b(?!\s*indx)", "Prusa CORE One 0.4 nozzle"),
          (r"\bprusa\s*mini\b", "Prusa MINI 0.4 nozzle"), (r"\bprusa\s*xl\W*(?:5\s*t|5\s*(?:tool|head))", "Prusa XL 5T 0.4 nozzle"),
          (r"\bprusa\s*xl\b", "Prusa XL 0.4 nozzle"), (r"\bvoron\s*(?:v)?2\.4(?:r2)?\s*(250|300|350)\b", "Voron 2.4 {} 0.4 nozzle"),
          (r"\bvoron\s*trident\s*(250|300|350)\b", "Voron Trident {} 0.4 nozzle"), (r"\bvoron\s*(?:v)?0\.[12]\b", "Voron 0.1 0.4 nozzle"),
          (r"\bvoron\s*switchwire\b", "Voron Switchwire 250 0.4 nozzle"), (r"\bsnapmaker\s*u1\b", "Snapmaker U1 (0.4 nozzle)"),
          (r"\bsnapmaker\s*j1s?\b", "Snapmaker J1 (0.4 nozzle)"), (r"\bsnapmaker\s*artisan\b", "Snapmaker Artisan (0.4 nozzle)"))
# A Prusa on PrusaLink is often called by its model alone.
PRUSALINK = ((r"^\W*mini\b", "Prusa MINI 0.4 nozzle"), (r"^\W*xl\W*5\s*t?\b", "Prusa XL 5T 0.4 nozzle"), (r"^\W*xl\b", "Prusa XL 0.4 nozzle"))
PLATES = ("Textured PEI Plate", "High Temp Plate", "Cool Plate", "Supertack Plate", "Textured Cool Plate", "Engineering Plate")


def orca_printer(p: dict) -> str | None:
    """The OrcaSlicer printer a farm printer is, or None when OrcaSlicer has no profile for it."""
    model, name = str(p.get("model") or "").strip(), str(p.get("name") or "").strip()
    if str(p.get("family") or p.get("connection_type") or "").lower() == "bambu":
        k = re.sub(r"\s+", " ", re.sub(r"^BAMBU\s*LAB\s*", "", model.upper()))
        k = BAMBU_CODES.get(k, k)
        if k in BAMBU:
            return f"{BAMBU[k]} 0.4 nozzle"
    link = str(p.get("family") or p.get("connection_type") or "").lower() in ("prusalink", "prusa")
    for text in (model, name):
        for pattern, preset in OTHERS + (PRUSALINK if link else ()):
            m = re.search(pattern, text, re.I)
            if m:
                return preset.format(*m.groups())
    return None


def key_of(p: dict) -> str:
    return f"{p['source']}::{p['id']}"


def flatten(listing: dict | None) -> dict[str, list[dict]]:
    """The engine's preset listing as three flat lists, the person's own presets first."""
    out: dict[str, list[dict]] = {"printer": [], "process": [], "filament": []}
    for tier in TIERS:
        for kind, into in out.items():
            for p in ((listing or {}).get(tier) or {}).get(kind) or []:
                if not p.get("id"):
                    continue
                fits = p.get("compatible_printers")
                into.append({"source": p.get("source") or tier, "id": str(p["id"]), "name": p.get("name") or str(p["id"]),
                             "inherits": p.get("inherits") or None, "fits": fits if isinstance(fits, list) else None,
                             "type": p.get("filament_type") or None, "mine": tier != "standard"})
    return out


def with_nozzle(system: str, diameter) -> str:
    """ "Bambu Lab H2D 0.4 nozzle" with another nozzle: "Bambu Lab H2D 0.6 nozzle"."""
    try:
        d = float(diameter)
    except (TypeError, ValueError):
        return system
    return re.sub(r"\b0?\.\d+(?=\s*nozzle)", f"{d:g}", system, count=1, flags=re.I) if d > 0 else system


def system_printer(base: str | None, presets: dict, nozzle) -> str | None:
    if not base:
        return None
    moved = with_nozzle(base, nozzle)
    has = any(not p["mine"] and p["name"] == moved for p in presets["printer"])
    return moved if moved != base and has else base


def profiles_for(name: str, system: str | None, presets: dict) -> list[dict]:
    """Printer profiles for a farm printer: the person's own for it, their others from the same OrcaSlicer printer,
    then OrcaSlicer's own. Their own is left out while it is for another nozzle than the printer reports."""
    own, others, std = [], [], []
    for p in presets["printer"]:
        if p["mine"] and p["name"] == name + PRESET_SUFFIX and p["inherits"] in (None, system):
            own.append(p)
        elif p["mine"] and system and p["inherits"] == system:
            others.append(p)
        elif not p["mine"] and system and p["name"] == system:
            std = [p]
    return own + others + std


def names_printer(name: str, system: str, any_nozzle: bool) -> bool:
    """Whether a Bambu preset's name says it is for this printer: "@BBL H2D" (the 0.4 nozzle), "@BBL H2D 0.6 nozzle"."""
    m = re.match(r"^Bambu Lab (.+?) (\d?\.\d+) nozzle$", system or "")
    if not m:
        return False
    tag = "@BBL " + {"X1 Carbon": "X1C"}.get(m[1], m[1])
    at = name.find(tag)
    if at < 0:
        return False
    rest = name[at + len(tag):]
    nozzle = re.match(r"^\s+(\d?\.\d+)\s*nozzle", rest, re.I)
    if nozzle:
        return float(nozzle[1]) == float(m[2])
    if re.match(r"^[A-Za-z0-9]", rest):          # "@BBL H2DP" is another printer
        return False
    return any_nozzle or float(m[2]) == 0.4


def fitting(items: list[dict], system: str | None, profile: str | None, kind: str) -> list[dict]:
    """The presets of one kind that fit a printer, the person's own first."""
    if not system:
        return []

    def fits(p):
        return p["fits"] is not None and (system in p["fits"] or (profile or "") in p["fits"])
    std = [p for p in items if not p["mine"] and fits(p)]
    names = {p["name"] for p in std}
    mine = [p for p in items if p["mine"] and (
        fits(p) or (p["inherits"] in names) or
        (not p["inherits"] and p["fits"] is None and names_printer(p["name"], system, kind == "filament")))]
    return mine + std


def default_process(items: list[dict], embedded: str | None) -> dict | None:
    """The file's own process when it fits, else the person's own, else 0.20mm Standard, else the first."""
    def first(test):
        return next((p for p in items if test(p)), None)
    return (first(lambda p: embedded and p["name"] == embedded) or first(lambda p: p["mine"])
            or first(lambda p: re.search(r"0\.20mm.*standard", p["name"], re.I) and not re.search(r"0\.[2368]\s*nozzle", p["name"], re.I))
            or first(lambda p: re.search(r"standard|structural|optimal", p["name"], re.I) and "0.2" in p["name"])
            or (items[0] if items else None))


# ---------------------------------------------------------------- what is loaded

def hex_color(c) -> str:
    s = str(c or "").lstrip("#")
    return "#" + s[:6].upper() if re.fullmatch(r"[0-9a-fA-F]{6}([0-9a-fA-F]{2})?", s) else ""


def slot_label(ams: int, tray: int, ht: bool = False) -> str:
    """A slot as the printer's own screen names it: A1, HT-A, Rack 3, External 1."""
    if ams in (254, 255):
        return f"External {tray + 1}"
    if ht or 128 <= ams <= 135:
        return f"HT-{chr(65 + ams - 128)}" if 128 <= ams <= 135 else f"HT-{ams}"
    if 32 <= ams < 64:
        return f"Rack {tray + 1}"
    return f"{chr(65 + ams) if ams < 8 else ams + 1}{tray + 1}"


def loaded_slots(entry: dict | None) -> list[dict]:
    """The filaments loaded in one printer (an entry of the engine's /slicer/loaded-spools)."""
    out = []

    def add(t, ams, ht):
        out.append({"key": f"{ams}:{t.get('tray_id')}", "label": slot_label(int(ams), int(t.get("tray_id") or 0), ht),
                    "type": str(t.get("tray_type") or "").upper(), "name": t.get("tray_sub_brands") or t.get("tray_type"),
                    "sub": t.get("tray_sub_brands"), "color": hex_color(t.get("tray_color")), "saved": t.get("saved_preset")})
    for unit in (entry or {}).get("ams") or []:
        for t in unit.get("trays") or []:
            if t.get("tray_type") and t.get("exists") is not False:
                add(t, unit.get("id"), bool(unit.get("is_ams_ht")))
    for t in (entry or {}).get("external") or []:
        if t.get("tray_type"):
            add(t, t["ams_id"] if t.get("ams_id") is not None else 255, False)
    return out


def _family(t) -> str:
    return re.sub(r"[-+ ].*$", "", str(t or "").upper())


def _distance(a, b) -> float:
    a, b = hex_color(a), hex_color(b)
    if not a or not b:
        return 1e6
    return math.dist(*[[int(x[i:i + 2], 16) for i in (1, 3, 5)] for x in (a, b)])


def default_slots(filaments: list[dict], slots: list[dict]) -> dict[int, str]:
    """One loaded slot per filament of the plate: the same material and nearest color first; a slot is used once while
    others are free."""
    used, out = set(), {}
    for f in filaments if slots else []:
        kind = str(f.get("type") or "").upper()

        def score(s):
            v = _distance(f.get("color"), s["color"])
            v -= 2000 if s["type"] == kind else 1000 if _family(s["type"]) == _family(kind) else 0
            return v + (500 if s["key"] in used else 0)
        best = min(slots, key=score)
        out[f["slot_id"]] = best["key"]
        used.add(best["key"])
    return out


def preset_for_type(kind, items: list[dict], sub=None) -> dict | None:
    t = str(kind or "PLA").upper()           # a plain model names no filament: most are printed in PLA
    pool = [p for p in items if str(p["type"] or "").upper() == t] or [p for p in items if _family(p["type"]) == _family(t)]
    # "@System" ones fit every printer and are tuned for none: only when the printer has none of its own
    fit, pool = pool, [p for p in pool if p["mine"] or not p["name"].endswith("@System")] or pool
    if not pool:
        return items[0] if items else None
    named = [p for p in pool if sub and str(sub).lower() in p["name"].lower()]
    return (named or [p for p in pool if p["name"].startswith("Bambu ") and "basic" in p["name"].lower()]
            or [p for p in pool if p["name"].startswith("Generic ")] or [p for p in pool if p["mine"]]
            or [p for p in fit if p["name"].startswith("Generic ")] or pool)[0]     # rather than some maker's own


def preset_for_slot(slot: dict, items: list[dict], everything: list[dict]) -> dict | None:
    """The preset the slot is set to on the printer when it fits, else the closest by material and brand."""
    s = slot.get("saved")
    if s:
        ident = (s.get("preset_source"), str(s.get("preset_id")))
        hit = next((p for p in items if (p["source"], p["id"]) == ident), None) or \
            next((p for p in items if p["name"] == s.get("preset_name")), None) or \
            next((p for p in everything if (p["source"], p["id"]) == ident and p["mine"] and p["fits"] is None and not p["inherits"]), None)
        if hit:
            return hit
    return preset_for_type(slot["type"], items, slot["sub"])


# ---------------------------------------------------------------- the choices, and the request made from them

class Choices:
    """Everything the Slice screen shows for one file, plate and printer. pick: the person's own choices so far
    ({"profile", "process", "filaments": [{"slot_id", "slot", "preset"}]}); anything left out gets its default, and
    something that does not fit this printer raises ValueError."""

    def __init__(self, printer: dict, nozzle, listing: dict, loaded: dict | None, filaments: list[dict],
                 embedded: str | None = None, pick: dict | None = None):
        pick = pick or {}
        self.presets = flatten(listing)
        self.plate = printer.get("installed_plate") if printer.get("installed_plate") in PLATES else None
        self.system = system_printer(orca_printer(printer), self.presets, nozzle)
        self.profiles = profiles_for(str(printer.get("name") or ""), self.system, self.presets)
        self.profile = self._chosen(self.profiles, pick.get("profile"), "printer profile") or (self.profiles[0] if self.profiles else None)
        fits_as = self.system if not self.profile else self.profile["name"] if not self.profile["mine"] else self.profile["inherits"] or self.system
        mine = self.profile["name"] if self.profile else None
        self.processes = fitting(self.presets["process"], fits_as, mine, "process")
        self.process = self._chosen(self.processes, pick.get("process"), "process") or default_process(self.processes, embedded)
        self.materials = fitting(self.presets["filament"], fits_as, mine, "filament")
        self.slots = loaded_slots(loaded)
        self.filaments = filaments or [{"slot_id": 1, "type": "", "color": "", "used_in_plate": True}]
        self.rows = self._map(pick.get("filaments") or [])

    @staticmethod
    def _chosen(items, key, what):
        if not key:
            return None
        hit = next((p for p in items if key_of(p) == key), None)
        if not hit:
            raise ValueError(f"that {what} does not fit this printer")
        return hit

    def _map(self, picks: list[dict]) -> list[dict]:
        used = [f for f in self.filaments if f.get("used_in_plate") is not False]
        slots, asked = default_slots(used, self.slots), {p.get("slot_id"): p for p in picks}
        out = []
        for f in used:
            a = asked.get(f["slot_id"]) or {}
            slot = next((s for s in self.slots if s["key"] == (a.get("slot") or slots.get(f["slot_id"]))), None)
            if a.get("slot") and not slot:
                raise ValueError("that filament is not loaded in this printer any more")
            preset = self._chosen(self.materials, a.get("preset"), "filament") or \
                (preset_for_slot(slot, self.materials, self.presets["filament"]) if slot else preset_for_type(f.get("type"), self.materials))
            out.append({"slot_id": f["slot_id"], "type": f.get("type") or "", "color": hex_color(f.get("color")), "slot": slot, "preset": preset,
                        "matches": not slot or not f.get("type") or _family(slot["type"]) == _family(f["type"])})
        return out

    @property
    def problem(self) -> str | None:
        """Why this printer cannot be sliced for, or None."""
        if not self.profile:
            return "The farm can't slice for this printer yet. Slice on a computer and upload the file"
        if not self.process:
            return f"No process fits {self.profile['name']}"
        missing = next((r for r in self.rows if not r["preset"]), None)
        return f"No filament preset fits {missing['type'] or 'filament ' + str(missing['slot_id'])} on this printer" if missing else None

    def answer(self) -> dict:
        def item(p, **more):
            return {"key": key_of(p), "name": p["name"], "mine": p["mine"], **more}
        return {
            "profiles": [item(p) for p in self.profiles], "profile": key_of(self.profile) if self.profile else None,
            "processes": [item(p) for p in self.processes], "process": key_of(self.process) if self.process else None,
            "slots": [{k: s[k] for k in ("key", "label", "type", "name", "color")} for s in self.slots],
            "presets": [item(p, type=p["type"]) for p in self.materials],
            "filaments": [{"slot_id": r["slot_id"], "type": r["type"], "color": r["color"],
                           "slot": r["slot"]["key"] if r["slot"] else None,
                           "preset": key_of(r["preset"]) if r["preset"] else None,
                           "preset_name": r["preset"]["name"] if r["preset"] else None,
                           "matches": r["matches"]} for r in self.rows],
            "problem": self.problem,
        }

    def request(self, plate: int | None) -> dict:
        """The engine's slice request. Its filaments are positional: every filament of the project, used or not."""
        if self.problem:
            raise ValueError(self.problem)

        def ref(p):
            return {"source": p["source"], "id": p["id"]}
        rows = {r["slot_id"]: r for r in self.rows}
        first = self.rows[0]["preset"]
        presets, colors = [], []
        for f in self.filaments:
            r = rows.get(f["slot_id"])
            presets.append(ref(r["preset"] if r else preset_for_type(f.get("type"), self.materials) or first))
            colors.append((r["slot"]["color"] if r and r["slot"] else "") or hex_color(f.get("color")))
        return {"printer_preset": ref(self.profile), "process_preset": ref(self.process), "filament_preset": presets[0],
                "filament_presets": presets, "filament_colours": colors, **({"plate": plate} if plate else {}),
                # the build plate on the printer, when the farm knows it: it sets how hot the bed gets
                **({"bed_type": self.plate} if self.plate and (self.system or "").startswith("Bambu Lab ") else {})}


def _plain(model) -> str:
    """A model name to compare by: "Bambu Lab P3C" and "p3c" are the same."""
    k = re.sub(r"[^A-Z0-9]", "", re.sub(r"^\s*BAMBU\s*LAB\s*", "", str(model or "").upper()))
    return re.sub(r"[^A-Z0-9]", "", BAMBU_CODES.get(k, k))


def runs_on(sliced_for: str | None, printer: dict) -> bool | None:
    """Whether G-code sliced for a printer model runs on this printer; None when the file does not say what it is for.
    A printer OrcaSlicer has no profile for only gets files that name its own model: G-code for another machine can
    drive the head into something."""
    if not sliced_for:
        return None
    a, b = orca_printer({"model": sliced_for, "family": "bambu"}), orca_printer(printer)
    if a and b:
        return a == b
    want = _plain(sliced_for)
    return bool(want) and want in (_plain(printer.get("model")), _plain(printer.get("name")))
