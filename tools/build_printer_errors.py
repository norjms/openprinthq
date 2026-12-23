#!/usr/bin/env python3
"""Rebuild the generated lists in backend/app/data/printer_errors (the hub loads them into its printer_error_text table).

    python3 tools/build_printer_errors.py --hms ../OrcaSlicer/resources/hms --prusa ../Prusa-Error-Codes/yaml

--hms is an OrcaSlicer checkout's resources/hms: Bambu's own list of HMS and print-error codes, one file per printer
model (hms_en_<serial prefix>.json), and the choices its error windows offer (hms_action_<serial prefix>.json).
OrcaSlicer has no error list for any other brand. Run it again whenever OrcaSlicer updates those files: each hub sees
that the list changed at its next start and reloads it, keeping what its team edited.

--prusa is a checkout of https://github.com/prusa3d/Prusa-Error-Codes (yaml/*.yaml). Needs PyYAML.

The other files there are written by hand, in plain words, from what each maker's firmware and support site document;
docs/printer-errors.md says which.
"""
import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "backend" / "app" / "data" / "printer_errors"
HEAD = "model\tcode\ttitle\tdetail\taction\tchoices"
# The numbers of the buttons in OrcaSlicer's error window (src/slic3r/GUI/ReleaseNote.hpp, PrintErrorButton).
CHOICES = {2: "Resume", 3: "Resume (defects are fine)", 4: "Resume (problem solved)", 5: "Stop", 6: "Check the assistant",
           7: "Filament came out, continue", 8: "Not yet, try again", 9: "Continue", 10: "Load filament", 11: "OK",
           12: "Filament loaded, resume", 13: "View live video", 23: "Don't remind me next time", 25: "Ignore, don't remind me",
           27: "Ignore and resume", 28: "Problem solved, resume", 29: "Turn off the fire alarm", 34: "Retry (problem solved)", 35: "Stop drying"}
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend" / "app" / "services"))
from error_words import clean, split  # noqa: E402


def bambu(folder: Path) -> list[str]:
    texts: dict[str, dict[str, str]] = {}
    for f in sorted(folder.glob("hms_en_*.json")):
        model = f.stem.rsplit("_", 1)[1]
        data = json.loads(f.read_text(encoding="utf-8")).get("data") or {}
        for group in ("device_hms", "device_error"):
            for x in (data.get(group) or {}).get("en") or []:
                code = re.sub(r"[^0-9A-F]", "", str(x.get("ecode") or "").upper())
                if len(code) in (8, 16):
                    texts.setdefault(code, {})[model] = clean(x.get("intro"))
    buttons: dict[str, set] = {}
    for f in sorted(folder.glob("hms_action_*.json")):
        for x in json.loads(f.read_text(encoding="utf-8")).get("data") or []:
            names = [CHOICES[a] for a in x.get("actions") or [] if a in CHOICES]
            if names:
                buttons.setdefault(str(x.get("ecode") or "").upper(), set()).add("; ".join(names))
    rows = []
    for code in sorted(texts):
        by = texts[code]
        said = Counter(t for t in by.values() if t)
        merged = said.most_common(1)[0][0] if said else ""
        pick = buttons.get(code) or set()
        choice = next(iter(pick)) if len(pick) == 1 else ""
        rows.append("\t".join(("", code, *split(merged), choice)))
        for model, t in sorted(by.items()):
            if t and t != merged:
                rows.append("\t".join((model, code, *split(t), choice)))
    return rows


KEEP = re.compile(r"^(?:[A-Z]*\d[A-Z0-9]*|MMU|USB|PCB|MCU|XY|XYZ|FINDA|TMC|BBF|ESP|EEPROM|LAN|QR|UI|HW|PWM|ADC|SPI|PSU|AC|LED|HEPA|XL|XL-CAN|XL\+)$")
# Titles fit the printer's small screen; these write them out.
FULL = [(r"\bFSENSORS\b", "FILAMENT SENSORS"), (r"\b(?:FSENSOR|FS)\b", "FILAMENT SENSOR"), (r"\bFIL(?:AM)?\.", "FILAMENT"), (r"\bFW\b", "FIRMWARE"),
        (r"\bEXTR\.", "EXTRUDER"), (r"\bDIDN'?T TRIGG(?:ER)?\b\.?", "DIDN'T TRIGGER"), (r"\bERR\b\.?", "ERROR"), (r"\bFIRMWAREXPRINTER\b", "FIRMWARE AND PRINTER"),
        (r"\bGCODE\b", "G-CODE")]
NAMES = {"openprinttag": "OpenPrintTag", "marlin": "Marlin", "g-code": "G-code"}
VAGUE = {"warning", "recommendation", "error", "mmu error", "unknown error", "internal error", "maintenance warning", "tool mapping"}


def sentence(title: str) -> str:
    """"HEATBREAK MINTEMP ERROR" -> "Heatbreak MINTEMP error"."""
    t = clean(title).upper()
    for old, new in FULL:
        t = re.sub(old, new, t)
    out = [w if KEEP.match(w.strip("?!.,")) or w in ("MINTEMP", "MAXTEMP", "X", "Y", "Z") else NAMES.get(w.lower(), w.lower()) for w in t.split(" ")]
    s = " ".join(out)
    return s[:1].upper() + s[1:]


def prusa(folder: Path) -> list[str]:
    import yaml
    seen, rows = set(), []
    for f in ("buddy-error-codes.yaml", "mmu-error-codes.yaml"):
        for e in yaml.safe_load((folder / f).read_text(encoding="utf-8"))["Errors"]:
            code = str(e["code"]).upper()
            fill = lambda s: clean(re.sub(r"%[-+0-9.]*l*[a-zA-Z]", "…", s))            # noqa: E731
            title, text = sentence(fill(e.get("title") or "")), fill(e.get("text") or "")
            _, det, act = split("x. " + text)
            if title.lower().rstrip(".") in VAGUE and split(text)[0]:       # "Warning" says nothing: the text does
                title, det, act = split(text)
            for model in (e.get("printers") or [""]):
                model = str(model).upper()
                if e.get("deprecated") or (model, code) in seen:
                    continue
                seen.add((model, code))
                rows.append("\t".join((model, code, title.rstrip("."), det, act, "; ".join(map(str, e.get("action") or [])))))
    return sorted(rows)


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--hms", type=Path)
    a.add_argument("--prusa", type=Path)
    o = a.parse_args()
    for name, folder, make in (("bambu", o.hms, bambu), ("prusa", o.prusa, prusa)):
        if folder:
            rows = make(folder)
            (OUT / f"{name}.tsv").write_text(HEAD + "\n" + "\n".join(rows) + "\n", encoding="utf-8")
            print(f"{name}: {len(rows)} rows")


if __name__ == "__main__":
    main()
