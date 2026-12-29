"""Models a person can adjust before printing: OpenSCAD scripts (.scad) with settings of their own.

A script says what can be adjusted the way OpenSCAD's Customizer reads it: simple values at the top, a comment above for
what a value means, and what it may be in a comment behind it. Reading that is done here. Making the model is done by
OpenSCAD, a program in a container of its own (openscad/): the hub sends the script and the values, and gets an STL.
"""
import re
from pathlib import Path

import httpx

from ..config import settings
from ..models import ModelFile

MOST, MAX_BYTES = 200, 2_000_000
_GROUP = re.compile(r"^\s*/\*\s*\[([^\]]*)\]\s*\*/\s*$")
_ASSIGN = re.compile(r"^\s*(\$?[A-Za-z_]\w*)\s*=\s*(\"(?:[^\"\\]|\\.)*\"|\[[^\[\]]*\]|[^;\"\[\]]+?)\s*;\s*(?://\s*(.*))?$")
_NUMBER = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")
_ESCAPE = {"n": "\n", "t": "\t", "r": "\r"}


class ScadError(Exception):
    """What a person reads when a model could not be made; `detail` is what OpenSCAD said."""

    def __init__(self, message: str, detail: str | None = None):
        super().__init__(message)
        self.detail = detail


def _num(text: str):
    text = text.strip()
    if not _NUMBER.match(text):
        return None
    v = float(text)
    return int(v) if v.is_integer() and abs(v) < 1e15 else v


def _value(text: str):
    """A plain value, or None for anything OpenSCAD would have to work out."""
    text = text.strip()
    if text in ("true", "false"):
        return text == "true"
    if text.startswith('"'):
        return re.sub(r"\\(.)", lambda m: _ESCAPE.get(m[1], m[1]), text[1:-1])
    if text.startswith("["):
        parts = [_num(x) for x in text[1:-1].split(",")]
        return parts if 1 <= len(parts) <= 4 and None not in parts else None
    return _num(text)


def _rule(note: str | None, value) -> dict:
    """What the comment behind a value allows: [1:10], [1:0.5:10], [a, b], [a:Small, b:Large], or one number."""
    note = (note or "").strip()
    if isinstance(value, bool):
        return {}
    m = re.match(r"^\[(.*)\]", note)
    if not m:
        n = _num(note)
        if n is None or n <= 0:
            return {}
        return {"max_length": int(n)} if isinstance(value, str) else {"step": n}
    inside = m[1]
    if "," not in inside and not isinstance(value, str):
        ends = [_num(x) for x in inside.split(":")]
        if None not in ends:
            if len(ends) == 3:
                return {"min": ends[0], "step": ends[1], "max": ends[2]}
            if len(ends) == 2:
                return {"min": ends[0], "max": ends[1]}
            return {"max": ends[0]}
    if isinstance(value, list):
        return {}
    options = []
    for part in inside.split(","):
        left, _, label = part.partition(":")
        left = left.strip().strip('"')
        v = left if isinstance(value, str) else _num(left)
        if v is not None:
            options.append({"value": v, "label": label.strip().strip('"') or str(left)})
    return {"options": options} if options else {}


def params(source: str) -> list[dict]:
    """The values a script offers to change: [{name, label, note, group, value, ...rule}], in the script's order."""
    out: dict[str, dict] = {}
    group, note, inside = None, None, False
    for line in source[:MAX_BYTES].splitlines():
        if inside:                                       # a comment over several lines
            inside = "*/" not in line
            continue
        g = _GROUP.match(line)
        if g:
            group, note = g[1].strip() or None, None
            continue
        if line.strip().startswith("//"):
            note = line.strip()[2:].strip() or None
            continue
        if line.strip().startswith("/*"):
            inside, note = "*/" not in line, None
            continue
        if re.match(r"^\s*(module|function)\b", line) or "{" in re.sub(r'"(?:[^"\\]|\\.)*"|//.*', "", line):
            break                                        # where the script itself begins, as in OpenSCAD
        a = _ASSIGN.match(line)
        if a and (group or "").lower() != "hidden" and not a[1].startswith("$"):
            v = _value(a[2])
            if v is not None and len(out) < MOST:
                label = a[1].replace("_", " ").strip()
                shown = None if (group or "").lower() == "global" else group
                out[a[1]] = {"name": a[1], "label": label[:1].upper() + label[1:], "note": note, "group": shown,
                             "value": v, **_rule(a[3], v)}
        note = None
    return list(out.values())


def is_script(f: ModelFile) -> bool:
    return bool(f.library_rel) and f.filename.lower().endswith(".scad")


def path_of(f: ModelFile) -> Path:
    p = Path(settings().library_root) / (f.library_rel or "")
    if not is_script(f) or not p.is_file():
        raise ScadError("This file is no longer in the library.")
    if p.stat().st_size > MAX_BYTES:
        raise ScadError("This script is too large to adjust here.")
    return p


def read(f: ModelFile) -> list[dict]:
    return params(path_of(f).read_text("utf-8", "replace"))


def clean(offered: list[dict], values: dict) -> dict:
    """The values that differ from the script's own, each checked against what the script allows."""
    out = {}
    for p in offered:
        if p["name"] not in values:
            continue
        v, was, name = values[p["name"]], p["value"], p["label"]
        if isinstance(was, bool):
            ok = isinstance(v, bool)
        elif isinstance(was, str):
            ok = isinstance(v, str) and len(v) <= (p.get("max_length") or 500)
        elif isinstance(was, list):
            ok = isinstance(v, list) and len(v) == len(was) and all(_is_number(x) for x in v)
        else:
            ok = _is_number(v)
        if isinstance(was, str) and isinstance(v, str) and len(v) > (p.get("max_length") or 500):
            raise ScadError(too_long(name, v, p.get("max_length") or 500))
        if not ok:
            raise ScadError(f"{name} can't be that.")
        if p.get("options") and v not in [o["value"] for o in p["options"]]:
            raise ScadError(f"{name} is one of: {', '.join(o['label'] for o in p['options'])}.")
        for x in v if isinstance(v, list) else [v] if _is_number(v) else []:
            if p.get("min") is not None and x < p["min"]:
                raise ScadError(f"{name} is at least {p['min']}.")
            if p.get("max") is not None and x > p["max"]:
                raise ScadError(f"{name} is at most {p['max']}.")
        if v != was:
            out[p["name"]] = v
    return out


def too_long(name: str, text: str, most: int) -> str:
    return f"{name} has room for {most} letters. This text has {len(text)}."


def fonts(source: str, offered: list[dict], values: dict) -> list[str]:
    """The fonts a script draws its texts with, with these values. "" is OpenSCAD's own."""
    names = {p["name"] for p in offered}
    out = [str(values.get(p["name"], p["value"])) for p in offered if isinstance(p["value"], str) and "font" in p["name"].lower()]
    out += [v for n, v in re.findall(r'(\w*font\w*)\s*=\s*"([^"\n]{0,200})"', source, re.I) if n not in names]
    return list(dict.fromkeys(out))[:10] or [""]


def lacks(f: ModelFile, values: dict, names: list[str] | None = None) -> str | None:
    """What a person is told about letters a font doesn't have: they come out as empty boxes. None when all is well,
    or when the part that makes the models can't say."""
    source = path_of(f).read_text("utf-8", "replace")
    offered = params(source)
    texts = [str(values.get(p["name"], p["value"])) for p in offered
             if isinstance(p["value"], str) and not p.get("options") and "font" not in p["name"].lower()
             and (p["name"] in names if names is not None else p["name"] in values)]
    if not "".join(texts).strip() or not settings().openscad_url:
        return None
    try:
        r = httpx.post(settings().openscad_url.rstrip("/") + "/letters", timeout=20,
                       json={"text": "".join(texts)[:2000], "fonts": fonts(source, offered, values)})
        said = [(x["font"], x["missing"]) for x in r.json()["fonts"] if x["missing"]] if r.status_code == 200 else []
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return None
    return " ".join(f"The font {font} has no {' '.join(missing)}. An empty box is drawn there." for font, missing in dict(said).items()) or None


def _is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) < 1e9


def ready() -> bool:
    """Whether OpenSCAD is there. An older installation has none."""
    url = settings().openscad_url
    if not url:
        return False
    try:
        return bool(httpx.get(url, timeout=8).raise_for_status().json().get("version"))
    except (httpx.HTTPError, ValueError, AttributeError):
        return False


def make(f: ModelFile, values: dict) -> bytes:
    """The model as an STL. The model's other scripts go along, for a script that uses them."""
    main = path_of(f)
    others = [Path(settings().library_root) / o.library_rel for o in f.model.files if o.id != f.id and is_script(o)]
    send = [{"name": "model-to-make.scad", "text": main.read_text("utf-8", "replace")}]
    send += [{"name": p.name, "text": p.read_text("utf-8", "replace")} for p in others[:29]
             if re.fullmatch(r"\w[\w .()+-]{0,150}\.scad", p.name, re.I | re.A) and p.is_file() and p.stat().st_size <= MAX_BYTES]
    try:
        r = httpx.post(settings().openscad_url, json={"files": send, "values": values}, timeout=240)
    except httpx.HTTPError as e:
        raise ScadError("The part of OpenPrintHQ that makes adjustable models doesn't answer. Try again in a minute.") from e
    if r.status_code == 200:
        return r.content
    try:
        said = r.json()
    except ValueError:
        said = {}
    if r.status_code in (400, 413, 422, 429) and said.get("message"):
        raise ScadError(said["message"], said.get("details"))
    raise ScadError("This hub can't make adjustable models yet. Update OpenPrintHQ, then try again.")
