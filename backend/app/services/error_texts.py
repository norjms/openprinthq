"""What a printer's error means, in plain words, for every kind of printer the farm runs.

Printers say what is wrong in their own way: Bambu sends HMS and print-error codes, Klipper a sentence from its source,
the Snapmaker U1 and Creality wrap a code and a message in JSON, Elegoo and Anycubic send numbers, Prusa's printers only
"needs attention". explain() turns any of them into a title, a detail and what to do, from the hub's own tables:

- printer_error_text: one row per error, by source (which list it comes from), code or message text, and printer model
  where the wording differs. Filled from backend/app/data/printer_errors (seed()), kept up to date for Bambu from Bambu's
  own published list (refresh_bambu()), and open to rows of the team's own (origin "team"), which nothing overwrites.
- printer_error_unknown: codes no table has, with how often they were seen, so they can be looked up and added.
- printer_error_seed: which version of each list is loaded.

A code with no text is never shown on its own: it reads "Unknown error (code 0500-0600-0002-0006)".
docs/printer-errors.md has the sources and how to add to them.
"""
import csv
import hashlib
import json
import logging
import re
import threading
import time
from pathlib import Path

import httpx
from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from ..models import PrinterErrorSeed, PrinterErrorText, PrinterErrorUnknown, now
from .error_words import split

log = logging.getLogger("hub.error_texts")

DATA = Path(__file__).resolve().parent.parent / "data" / "printer_errors"
BAMBU_URL = "https://e.bambulab.com/query.php"
CACHE_S = 300                    # a row someone adds or changes shows within five minutes
UNKNOWN_EVERY_S = 3600           # the same unknown code is counted at most once an hour per process
COMMON = "common"

# Which lists to look in for each way the farm connects to a printer (the engine's connection types and alarm sources).
LISTS = {
    "bambu": ("openprinthq", "bambu"),         # ours first: codes whose own text sends people to Bambu's apps
    "klipper": ("klipper", "snapmaker_u1", "creality"),
    "moonraker": ("klipper", "snapmaker_u1", "creality"),
    "prusalink": ("prusa", "marlin"),
    "octoprint": ("marlin", "prusa", "klipper"),
    "mks": ("marlin",),
    "snapmaker": ("marlin",),
    "duet": ("duet",),
    "flashforge": ("flashforge",),
    "anycubic": ("anycubic", "klipper"),
    "elegoo": ("elegoo",),
    "elegoo_cc2": ("elegoo_cc2", "klipper"),
}
# Codes that only say "something is wrong": the printer's own words, if it sent any, say more.
GENERIC = {"PRINTER_ERROR", "PRINT_ERROR", "ATTENTION", "KLIPPY_SHUTDOWN", "KLIPPY_ERROR", "KLIPPY_DISCONNECTED", "HEATER_FAULT",
           "MESSAGE_BOX", "PRINTER_HALTED", "UNEXPLAINED", "PRINT_NOT_STARTED"}
# The engine's own stand-ins for those codes, which add nothing to the table's wording.
STAND_INS = re.compile(r"^(the printer reports an error|the printer needs attention|klipper reports \w+: the firmware)", re.I)

U1 = re.compile(r"\b(\d{4})-(05[1-9]\d|2052)-(\d{4})-(\d{4})\b")          # not 0500: Bambu writes 0500-0500-0001-0007
HEX = re.compile(r"\b(?:HMS|PRINT_ERR|ERR)?[_\s-]?((?:[0-9A-F]{4}[_-]?){1,3}[0-9A-F]{4})\b", re.I)
VENDOR = re.compile(r"\b(key\d{1,4}|QDE_\d{3}_\d{3}|E\d{4})\b", re.I)
FILLER = {"hms", "error", "err", "code", "printer", "print", "alarm", "fault", "unknown", "reported", "msg", "message", "the"}
NAMES = {"heater_bed": "bed", "extruder": "nozzle", "stepper_x": "X", "stepper_y": "Y", "stepper_z": "Z", "heater_generic": "chamber",
         "mcu": "mainboard", "e0": "toolhead 1", "e1": "toolhead 2", "e2": "toolhead 3", "e3": "toolhead 4"}


# ---------------------------------------------------------------- filling the tables

def _rows(path: Path) -> list[dict]:
    out = []
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
            title = (r.get("title") or "").strip()
            out.append({"source": path.stem, "model": (r.get("model") or "").strip().upper(), "lang": "en",
                        "match": (r.get("match") or "code").strip(), "code": (r.get("code") or "").strip(),
                        "title": title[:300], "detail": (r.get("detail") or "").strip() or None,
                        "action": (r.get("action") or "").strip() or None, "choices": (r.get("choices") or "").strip() or None,
                        "severity": (r.get("severity") or "").strip() or None, "internal": not title, "origin": "seed",
                        "updated_at": now()})
    return out


def _key(r) -> tuple:
    get = r.get if isinstance(r, dict) else lambda k: getattr(r, k)
    return (get("source"), get("model"), get("lang"), get("match"), get("code"))


def seed(c, folder: Path | None = None) -> dict[str, int]:
    """Load each list that is new or has changed since it was last loaded (c: a connection, inside init_db's
    transaction). Rows the team wrote and rows refreshed from Bambu stay as they are. {source: rows loaded}."""
    have = dict(c.execute(select(PrinterErrorSeed.source, PrinterErrorSeed.digest)).all())
    done = {}
    for path in sorted((folder or DATA).glob("*.tsv")):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if have.get(path.stem) == digest:
            continue
        t = PrinterErrorText.__table__
        c.execute(delete(t).where(t.c.source == path.stem, t.c.origin == "seed"))
        kept = {tuple(r) for r in c.execute(select(t.c.source, t.c.model, t.c.lang, t.c.match, t.c.code).where(t.c.source == path.stem))}
        rows = [r for r in {_key(r): r for r in _rows(path)}.values() if _key(r) not in kept]
        if rows:
            c.execute(insert(t), rows)
        c.execute(delete(PrinterErrorSeed.__table__).where(PrinterErrorSeed.__table__.c.source == path.stem))
        c.execute(insert(PrinterErrorSeed.__table__), [{"source": path.stem, "digest": digest, "rows": len(rows), "loaded_at": now()}])
        done[path.stem] = len(rows)
    if done:
        forget()
    return done


def refresh_bambu(db: Session, prefixes=()) -> dict:
    """Bambu's published list as it stands today: the general one, and the one of each printer model on the farm (by
    the first three characters of its serial number), since a new model's codes appear there.
    Bambu's newer wording replaces the shipped one; the team's own rows stay. {"changed": n}."""
    changed = 0
    for model in ["", *sorted({str(x).upper() for x in prefixes if x})]:
        r = httpx.get(BAMBU_URL, params={"lang": "en", **({"d": model} if model else {})}, timeout=30)
        data = r.json().get("data") or {}
        got = {}
        for group in ("device_error", "device_hms"):
            for x in ((data.get(group) or {}).get("en") or []) if isinstance(data, dict) else []:
                code = re.sub(r"[^0-9A-F]", "", str(x.get("ecode") or "").upper())
                if len(code) in (8, 16):
                    got[code] = str(x.get("intro") or "").strip()
        if not got:
            continue
        rows = {(x.model, x.code): x for x in db.scalars(select(PrinterErrorText).where(
            PrinterErrorText.source == "bambu", PrinterErrorText.lang == "en", PrinterErrorText.model.in_({"", model})))}
        for code, text in got.items():
            title, detail, action = split(text)
            base, mine = rows.get(("", code)), rows.get((model, code))
            row = mine if model else base
            if model and row is None and base is not None and (base.title, base.detail or "", base.action or "") == (title[:300], detail, action):
                continue                                               # nothing of its own to say for this model
            if row is None:
                if model and not text:
                    continue
                db.add(PrinterErrorText(source="bambu", model=model, lang="en", match="code", code=code, title=title[:300],
                                        detail=detail or None, action=action or None, internal=not title, origin="bambu"))
                changed += 1
            elif row.origin != "team" and title and (row.title, row.detail or "", row.action or "") != (title[:300], detail, action):
                row.title, row.detail, row.action = title[:300], detail or None, action or None
                row.internal, row.origin, row.updated_at = False, "bambu", now()
                changed += 1
        db.flush()
    if changed:
        forget()
    return {"changed": changed}


# ---------------------------------------------------------------- reading them

_cache: dict | None = None
_cache_at = 0.0
_lock = threading.Lock()


def forget():
    """Read the tables again at the next look-up."""
    global _cache
    _cache = None


def _pattern(text: str) -> re.Pattern:
    parts = [re.escape(p) for p in re.sub(r"\s+", " ", text.lower()).split("*")]
    return re.compile("(.*?)".join(parts) if not parts[-1] == "" else "(.*?)".join(parts[:-1]) + "(.*)", re.I | re.S)


def _tables(db: Session | None = None) -> dict:
    """{"codes": {(source, code): {model: row}}, "texts": {source: [(pattern, row)]}}, kept for five minutes."""
    global _cache, _cache_at
    with _lock:
        if _cache is not None and time.monotonic() - _cache_at < CACHE_S:
            return _cache
        own = None
        try:
            if db is None:
                from ..db import SessionLocal
                db = own = SessionLocal()
            t = PrinterErrorText
            rows = db.execute(select(t.source, t.model, t.match, t.code, t.title, t.detail, t.action, t.choices, t.severity,
                                     t.internal, t.origin).where(t.lang == "en")).mappings().all()
        finally:
            if own is not None:
                own.close()
        codes: dict = {}
        texts: dict = {}
        for r in rows:
            r = dict(r)
            if r["match"] == "text":
                texts.setdefault(r["source"], []).append((_pattern(r["code"]), len(r["code"].replace("*", "")), r))
            else:
                codes.setdefault((r["source"], r["code"].upper()), {})[r["model"]] = r
        for v in texts.values():
            v.sort(key=lambda x: (x[2]["origin"] != "team", -x[1]))           # the team's own first, then the most exact
        _cache, _cache_at = {"codes": codes, "texts": texts}, time.monotonic()
        return _cache


def norm(code) -> str:
    """One spelling per code: HMS_0500_0600_0002_0005, 0500-0600-0002-0005 and 0500060000020005 are the same."""
    s = str(code or "").strip()
    if not s:
        return ""
    if U1.fullmatch(s) or VENDOR.fullmatch(s):
        return s.upper()
    if m := re.fullmatch(r"(heater_fault)_\d+", s, re.I):                  # the farm's own: which heater is in the message
        return m[1].upper()
    h = re.sub(r"[_\s-]", "", re.sub(r"^(HMS|PRINT_ERR|ERR)[_\s-]?", "", s, flags=re.I)).upper()
    return h if len(h) in (8, 12, 16) and re.fullmatch(r"[0-9A-F]+", h) else s.upper()


def shown(code) -> str:
    """The code as people meet it on the printer and in its maker's help pages."""
    c = norm(code)
    return "-".join(c[i:i + 4] for i in range(0, len(c), 4)) if re.fullmatch(r"[0-9A-F]{8}|[0-9A-F]{16}", c) else c


def unwrap(text) -> tuple[str, str | None]:
    """The words and the code inside a printer's message: {"code":"key835","msg":"..."}, {"coded":"0003-0522-...", ...},
    "!! ..." and "HMS error: HMS_0500_..."."""
    s = str(text or "").strip()
    code = None
    m = re.search(r"\{.*\}", s, re.S)
    if m and re.search(r"\"(?:coded|code|msg)\"", m[0]):
        body = None
        try:
            body = json.loads(m[0], strict=False)
        except ValueError:                        # firmwares put quotes and newlines in the message without escaping them
            c = re.search(r"\"(?:coded|code)\"\s*:\s*\"([^\"]+)\"", m[0])
            w = re.search(r"\"msg\"\s*:\s*\"(.*?)\"\s*(?:,\s*\"(?:values|oneshot|action|is_persistent)\"|\})", m[0], re.S)
            body = {"code": c[1] if c else None, "msg": w[1] if w else ""}
        if isinstance(body, dict):
            code, s = body.get("coded") or body.get("code"), str(body.get("msg") or "").strip()
    s = re.sub(r"<br\s*/?>|\\n", " ", re.sub(r"^\s*(?:!!|error:|recv:|//)\s*", "", s, flags=re.I))
    # Klipper ends every shutdown message with how to restart it
    s = re.split(r"Once the underlying issue is corrected", s)[0]
    s = re.sub(r"\s+", " ", s).strip()
    if not code:
        m = U1.search(s) or VENDOR.search(s)
        code = m[0] if m else None
        if not code and (m := HEX.search(s)) and re.search(r"\d", m[1]) and len(re.sub(r"[_-]", "", m[1])) in (8, 16):
            code = m[1]
    return s, (norm(code) or None) if code else None


def readable(text: str) -> bool:
    """Whether a message says something without its code: two words, and one of them not "error", "code" and the like."""
    t = U1.sub(" ", str(text or ""))
    t = re.sub(r"\b(?=\w*\d)[0-9A-Fa-fx_-]{3,}\b", " ", VENDOR.sub(" ", t))
    words = re.findall(r"[^\W\d_]{2,}", re.sub(r"\b(HMS|PRINT_ERR)[_-]", " ", t))
    return len(words) >= 2 and any(len(w) > 2 and w.lower() not in FILLER for w in words)


def _friendly(name: str) -> str:
    n = name.strip().strip("'\"")
    if n.lower() in NAMES:
        return NAMES[n.lower()]
    m = re.fullmatch(r"extruder(\d+)", n, re.I)
    return f"nozzle {int(m[1]) + 1}" if m else n


def _fill(text: str | None, groups: tuple, index: int | None) -> str:
    s = text or ""
    if index is not None:
        s = s.replace("{n}", str(index + 1))
    for i, g in enumerate(groups, 1):
        s = s.replace("{%d}" % i, _friendly(g or ""))
    s = re.sub(r"\s+", " ", re.sub(r"\{\w\}", "", s)).strip()
    return s[:1].upper() + s[1:]


def _model_row(by: dict, model: str | None) -> dict | None:
    m = re.sub(r"[^A-Z0-9_.]", "", str(model or "").upper())
    if m:
        best = max((k for k in by if k and (m == k or m.startswith(k))), key=len, default=None)
        if best:
            return by[best]
    return by.get("") or next(iter(by.values()), None)


def _by_code(tables: dict, lists, code: str, model) -> tuple[dict | None, int | None]:
    u = U1.fullmatch(code)
    if "openprinthq" in lists and (by := tables["codes"].get(("bambu", code))) and (row := _model_row(by, model))["origin"] == "team":
        return row, None                                                   # what the team wrote itself
    for src in lists:
        if u and src == "snapmaker_u1":
            _, mod, idx, num = u.groups()
            for c in (f"{mod}-{idx}-{num}", f"{mod}-*-{num}"):
                if by := tables["codes"].get((src, c)):
                    return _model_row(by, model), int(idx)
            continue
        keys = [code]
        if src == "prusa" and re.fullmatch(r"\d{5}", code):
            keys.append("XX" + code[2:])                               # the first two digits are the printer's model
        for c in keys:
            if by := tables["codes"].get((src, c)):
                return _model_row(by, model), None
    return None, None


def _sentences(*parts) -> str:
    return " ".join(p if p[-1] in ".!?…" else p + "." for p in (str(x or "").strip() for x in parts) if p)


def explain(source: str | None, code=None, text: str | None = None, model: str | None = None, db: Session | None = None,
            printer: str | None = None) -> dict:
    """One error in plain words: title, detail, action, choices (what the printer's own window offers), message (all of it
    as sentences), code (for looking it up), raw (what the printer sent), severity, known and internal (a code the maker
    lists without any text, which its own apps do not show)."""
    words, inner = unwrap(text)
    if STAND_INS.match(words):         # the engine's, not the printer's: "(filament runout, MMU or ...)" is only a guess
        words = ""
    given = norm(code)
    c = inner if inner and (not given or given in GENERIC or given == inner) else given or inner or ""
    src = (source or "").lower() or None
    lists = LISTS.get(src) or tuple(dict.fromkeys(x for v in LISTS.values() for x in v))
    try:
        tables = _tables(db)
    except Exception as e:  # noqa: BLE001 - a hub that can't read the table still shows what the printer said
        log.warning("printer error texts: %s", e)
        tables = {"codes": {}, "texts": {}}
    row, index, groups = None, None, ()
    if c and c not in GENERIC:
        row, index = _by_code(tables, lists, c, model)
    silent = bool(row and row["internal"])
    if silent:
        row = None
    internal = silent and given != "UNEXPLAINED"      # the farm's alert about a failed print with only such a code: to be shown
    own = readable(words)
    if row is None and words and not internal:
        for s in lists:
            hit = next(((m, r) for p, _, r in tables["texts"].get(s, ()) if (m := p.search(words))), None)
            if hit:
                groups, row = hit[0].groups(), hit[1]
                break
    if row is None and not own and not internal:
        for g in ([c] if c in GENERIC else []) + ([c] if c else []):
            if by := tables["codes"].get((COMMON, g)):
                row = _model_row(by, model)
                break
    out = {"code": shown(c) if c and c not in GENERIC else None, "raw": str(text or code or "").strip() or None,
           "internal": internal, "known": True, "severity": None, "choices": None}
    if row:
        out.update(title=_fill(row["title"], groups, index).rstrip("."), detail=_fill(row["detail"], groups, index) or None,
                   action=_fill(row["action"], groups, index) or None, choices=row["choices"], severity=row["severity"])
    elif own:
        t, d, a = split(words)
        out.update(title=t[:300], detail=d or None, action=a or None)
    else:
        label = shown(c) if c else ""
        why = "The printer's maker lists this code without saying what it means." if internal else \
            "There is no description for this code yet." if label else None
        out.update(title=f"Unknown error (code {label})" if label else "The printer reports an error", detail=why,
                   action="Look at the printer's screen.", known=False)
        if label and not internal:
            _note_unknown(src, c, model, text, printer)
    out["message"] = _sentences(out["title"], out["detail"], out["action"])
    return out


def alarm(row: dict, db: Session | None = None) -> dict:
    """An alarm from the farm's feed with its text in plain words: message is what to show, title, detail and action its
    parts, error_code the code for looking it up (None when the printer sent none), and raw_message what the printer or
    the farm said. `code` stays as the farm has it."""
    e = explain(row.get("source"), row.get("full_code") or row.get("code"), row.get("message"), row.get("fault_model"),
                db=db, printer=row.get("printer_name"))
    out = {k: v for k, v in row.items() if k != "fault_model"}
    out.update(message=e["message"], title=e["title"], detail=e["detail"], action=e["action"], choices=e["choices"],
               error_code=e["code"], raw_message=row.get("message"), known=e["known"], internal=e["internal"])
    return out


def alarms(rows, db: Session | None = None) -> list[dict]:
    """The farm's alarms in plain words, without the codes their maker lists with no text."""
    return [a for a in (alarm(r, db) for r in rows or []) if not a["internal"]]


# ---------------------------------------------------------------- codes nobody has described yet

_noted: dict[tuple, float] = {}


def _note_unknown(source: str | None, code: str, model, text, printer=None):
    """Count a code no table has, in a transaction of its own (the caller's may be read-only and rolled back)."""
    key = (source or "", code[:120])
    t = time.monotonic()
    if t - _noted.get(key, -UNKNOWN_EVERY_S) < UNKNOWN_EVERY_S:
        return
    _noted[key] = t
    try:
        from ..db import session_scope
        with session_scope() as s:
            row = s.scalar(select(PrinterErrorUnknown).where(PrinterErrorUnknown.source == key[0], PrinterErrorUnknown.code == key[1]))
            if row is None:
                s.add(PrinterErrorUnknown(source=key[0], code=key[1], model=(str(model or "")[:40] or None), text=(str(text or "")[:500] or None)))
            else:
                row.seen, row.last_seen = (row.seen or 0) + 1, now()
        log.info("printer error with no description: %s %s (%s)", key[0] or "?", code, model or "?")
    except Exception as e:  # noqa: BLE001 - counting must never stop an error from showing
        log.info("unknown printer code %s not recorded: %s", code, e)
