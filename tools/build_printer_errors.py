#!/usr/bin/env python3
"""Rebuild backend/app/data/printer_errors/bambu.tsv (the hub loads it into its printer_error_text table).

    python3 tools/build_printer_errors.py

It asks Bambu's own public service, the one Bambu Studio and OrcaSlicer fill their resources/hms from: the words of each
HMS and print-error code for every printer model (by the first three characters of its serial number), and the choices
the printer's own window offers. Run it again when Bambu adds printers or codes: each hub sees that the list changed at
its next start and reloads it, keeping what its team edited.

Every other list there is written by hand, in our own words; docs/printer-errors.md says for which printers.
"""
import json
import re
import sys
import urllib.request
from collections import Counter
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "backend" / "app" / "data" / "printer_errors"
HEAD = "model\tcode\ttitle\tdetail\taction\tchoices"
# What each numbered button of the printer's error window does.
CHOICES = {2: "Resume", 3: "Resume (defects are fine)", 4: "Resume (problem solved)", 5: "Stop", 6: "Check the assistant",
           7: "Filament came out, continue", 8: "Not yet, try again", 9: "Continue", 10: "Load filament", 11: "OK",
           12: "Filament loaded, resume", 13: "View live video", 23: "Don't remind me next time", 25: "Ignore, don't remind me",
           27: "Ignore and resume", 28: "Problem solved, resume", 29: "Turn off the fire alarm", 34: "Retry (problem solved)", 35: "Stop drying"}
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend" / "app" / "services"))
from error_words import clean, split  # noqa: E402


HOST = "https://e.bambulab.com"
MODELS = ("00M", "00W", "01P", "01S", "030", "039", "093", "094", "20P", "22E", "239", "26A", "31B", "32X", "331")


def ask(path: str) -> dict | list:
    with urllib.request.urlopen(urllib.request.Request(f"{HOST}/{path}", headers={"User-Agent": "OpenPrintHQ"}), timeout=60) as r:
        return json.load(r).get("data") or {}


def bambu() -> list[str]:
    texts: dict[str, dict[str, str]] = {}
    for model in MODELS:
        data = ask(f"query.php?lang=en&d={model}")
        for group in ("device_hms", "device_error"):
            for x in (data.get(group) or {}).get("en") or []:
                code = re.sub(r"[^0-9A-F]", "", str(x.get("ecode") or "").upper())
                if len(code) in (8, 16):
                    texts.setdefault(code, {})[model] = clean(x.get("intro"))
    buttons: dict[str, set] = {}
    for model in MODELS:
        for x in ask(f"hms/GetActionImage.php?lang=en&d={model}") or []:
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


def main():
    rows = bambu()
    if len(rows) < 5000:
        sys.exit(f"Bambu's service gave only {len(rows)} rows; the list stays as it is")
    (OUT / "bambu.tsv").write_text(HEAD + "\n" + "\n".join(rows) + "\n", encoding="utf-8")
    print(f"bambu: {len(rows)} rows")


if __name__ == "__main__":
    main()
