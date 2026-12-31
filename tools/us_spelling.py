#!/usr/bin/env python3
"""Finds British spelling in what people read: guides, pages, and messages in the code.

    python3 tools/us_spelling.py [--self-test]

Guides: everything but code. Pages (.svelte, .html): the text between the tags, and sentences in their scripts and
attributes. Code: sentences in .js, and what a .py file raises. Comments are for developers and stay, and so is everything
in `backticks`, which names a value or a field.
"""

from __future__ import annotations

import ast
import re
import subprocess
import sys
from pathlib import Path

WORDS = re.compile(
    r"\b(colour\w*|licen[c]es?|licenced|catalogues?|cancell(?:ed|ing)|unrecogni[s]ed|recogni[s]e[ds]?|"
    r"(?:customi|organi|prioriti|synchroni|optimi|minimi|maximi|normali|initiali|authori|summari|categori|speciali|personali|finali)s(?:e|es|ed|er|ing|ation)|"
    r"behaviours?|centres?|centred|grey|favourites?|neighbours?|labelled|labelling|travelled|modelling|fibres?|metres?|millimetres?|programme|whilst|aluminium|analyse[ds]?)\b",
    re.IGNORECASE,
)
SKIP = ("CHANGELOG", "/tests/", "/test/", "/vendor/", "/node_modules/", "farm/slicer/", "farm/THIRD_PARTY", "docs/requirements", "docs/demo.md")
SENTENCE = re.compile(r"[A-Za-z]{2,}[ ,.:].*[A-Za-z]{2,}")
STRING = re.compile(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"|`((?:[^`\\]|\\.)*)`")


def words(text: str) -> list[str]:
    return [m.group(0) for m in WORDS.finditer(text)]


def lines_of_guide(text: str) -> list[tuple[int, str]]:
    text = re.sub(r"```.*?```", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    return [(n, re.sub(r"`[^`]*`|\]\([^)]*\)|https?://\S+", " ", line)) for n, line in enumerate(text.split("\n"), 1)]


def blank(m: re.Match) -> str:
    return "\n" * m.group(0).count("\n") or " "


def strings(code: str) -> list[tuple[int, str]]:
    code = re.sub(r"/\*.*?\*/", blank, code, flags=re.S)
    code = re.sub(r"(?m)(^|\s)//.*$", " ", code)
    out = []
    for m in STRING.finditer(code):
        if code[m.end():m.end() + 1] == ":" and code[:m.start()].rstrip()[-1:] in ("{", ","):
            continue                                    # the name of a value, not text
        said = re.sub(r"\$\{[^}]*\}", " ", next(g for g in m.groups() if g is not None))
        if SENTENCE.search(said) and not re.search(r"[<>{}=;]|\bvar\(", said):
            out.append((code.count("\n", 0, m.start()) + 1, said))
    return out


def lines_of_page(text: str) -> list[tuple[int, str]]:
    out = []
    for m in re.finditer(r"<script[^>]*>(.*?)</script[^>]*>", text, re.S | re.I):
        start = text.count("\n", 0, m.start(1))
        out += [(start + n, s) for n, s in strings(m.group(1))]
    text = re.sub(r"<(script|style)[^>]*>.*?</\1[^>]*>|<!--.*?-->", blank, text, flags=re.S | re.I)
    for m in re.finditer(r"\b(?:title|placeholder|aria-label|alt|label|description|text|sub)=\"([^\"]*)\"", text):
        out.append((text.count("\n", 0, m.start()) + 1, re.sub(r"\{[^}]*\}", " ", m.group(1))))
    out += [(n, s) for n, s in strings(text)]
    for _ in range(4):                                  # expressions, the inner ones first
        text = re.sub(r"\{[^{}]*\}", blank, text, flags=re.S)
    text = re.sub(r"<[^>]*>", blank, text, flags=re.S)
    return out + list(enumerate(text.split("\n"), 1))


def lines_of_python(text: str) -> list[tuple[int, str]]:
    return [
        (n.lineno, re.sub(r"`[^`]*`", " ", n.value))
        for r in ast.walk(ast.parse(text))
        if isinstance(r, ast.Raise)
        for n in ast.walk(r)
        if isinstance(n, ast.Constant) and isinstance(n.value, str)
    ]


KINDS = {".md": lines_of_guide, ".svelte": lines_of_page, ".html": lines_of_page, ".js": strings, ".py": lines_of_python}


def found(root: Path) -> list[str]:
    files = subprocess.run(["git", "ls-files"], cwd=root, capture_output=True, text=True, check=True).stdout.split("\n")
    out = []
    for name in files:
        kind = KINDS.get(Path(name).suffix)
        if not kind or any(s in f"/{name}" for s in SKIP) or ".test." in name or name.startswith("tools/"):
            continue
        for line, text in kind((root / name).read_text(encoding="utf-8")):
            out += [f"{name}:{line}: {w}" for w in words(text)]
    return sorted(set(out))


def self_test() -> None:
    assert words("the colour of a licence, cancelled") == ["colour", "licence", "cancelled"]
    assert words("color license canceled catalog organize metered") == []
    assert lines_of_guide("a `colour` b")[0][1].split() == ["a", "b"]
    page = "<script>\n const x = 'Pick a colour first'; // a colour\n</script>\n<b class='colour'>{q.colour} grey</b>"
    hits = [w for _, s in lines_of_page(page) for w in words(s)]
    assert hits == ["colour", "grey"], hits
    assert [w for _, s in lines_of_python('"""colour"""\nraise ValueError("no colour, not `grey`")\n') for w in words(s)] == ["colour"]


def main() -> int:
    self_test()
    if "--self-test" in sys.argv:
        return 0
    hits = found(Path(__file__).resolve().parent.parent)
    for h in hits:
        print(h)
    print(f"{len(hits)} British spelling(s). US English: color, gray, center, canceled, license, catalog, organize (CONTRIBUTING.md)."
          if hits else "US English everywhere people read.")
    return 1 if hits else 0


if __name__ == "__main__":
    raise SystemExit(main())
