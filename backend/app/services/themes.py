"""The person's look: a named theme, their own accent and background color, "reduce transparency", text size and accessibility aids, saved on their hub account.

The themes come from the shared design package (openprinthq-ui). glass-dark is the only one today; the names exist so
that a light or high-contrast theme can be added without changing anything that stores or reads the choice.

Earlier hubs saved a "skin" and a light or dark "mode". Those are gone: every
saved value, known or not, becomes glass-dark (migrate_prefs, run once at startup by db.init_db).
"""
import re

from sqlalchemy import select, update

THEMES = ("glass-dark",)
DEFAULT_THEME = "glass-dark"
# Reduce transparency: "auto" follows the device's setting, "on" draws solid panels, "off" keeps glass.
TRANSPARENCY = ("auto", "on", "off")
OLD_KEYS = ("skin", "mode")
# Text size (1 is 100%) and what helps with reading and pointing, each a mark on the page (openprinthq-ui base.css).
TEXT_SCALE = (0.85, 1.5)
A11Y = ("underline", "focus", "targets", "font", "motion")
# Their own colors: an accent and a background tint, each #rrggbb, or empty for the theme's own. What a page makes of
# them is worked out in one place, openprinthq-ui's colors.js.
COLORS = ("accent", "tint")
COLOR = r"^(#[0-9a-fA-F]{6})?$"


def color(value) -> str:
    """A saved color in lower case, or empty for anything that is not one: it becomes CSS on every page."""
    return value.lower() if isinstance(value, str) and re.fullmatch(COLOR, value) else ""


def resolve_theme(value) -> str:
    """A saved theme, or the default for anything that is not a known theme (an old skin, a typo, nothing)."""
    return value if value in THEMES else DEFAULT_THEME


def normalize(prefs: dict | None) -> dict:
    """The person's choices with the look in its current form: theme and reduce_transparency, no skin or mode.
    Other choices are kept as they are."""
    p = dict(prefs or {})
    out = {k: v for k, v in p.items() if k not in OLD_KEYS}
    out["theme"] = resolve_theme(p.get("theme"))
    rt = p.get("reduce_transparency")
    out["reduce_transparency"] = rt if rt in TRANSPARENCY else "auto"
    for k in COLORS:
        if k in p:
            out[k] = color(p[k])
    return out


def look(prefs: dict | None) -> dict:
    """What the person chose about how pages look, for the farm's pages and Laser, which follow it (GET /api/nav/v1).
    Settings saves it all together. Someone who never touched them there has only the first, or nothing, and the farm's own
    saved look stands for the rest."""
    p = normalize(prefs)
    colors = {k: p[k] for k in COLORS if p.get(k)}
    if "text_scale" in p:
        return {"reduce_transparency": p["reduce_transparency"], "text_scale": p["text_scale"], "a11y": list(p.get("a11y") or []), **colors}
    return colors if p["reduce_transparency"] == "auto" else {"reduce_transparency": p["reduce_transparency"], **colors}


def migrate_prefs(conn) -> int:
    """Rewrite every saved look to the current form (every old skin becomes glass-dark). Returns rows changed."""
    from ..models import User
    t = User.__table__
    changed = 0
    for uid, prefs in conn.execute(select(t.c.id, t.c.prefs).where(t.c.prefs.isnot(None))).all():
        if not isinstance(prefs, dict) or not prefs:      # nothing saved (JSON null): nothing to move
            continue
        new = normalize(prefs)
        if new != prefs:
            conn.execute(update(t).where(t.c.id == uid).values(prefs=new))
            changed += 1
    return changed
