"""The person's look is a named theme (glass-dark) and a reduce-transparency choice. Saved skins from before themes
migrate to glass-dark. /api/theme/look answers npmplus (shared key + signed-in email) and nobody else."""
import secrets as _s

from fastapi.testclient import TestClient
from sqlalchemy import text

from tests.test_teams import as_user, real_auth  # noqa: F401  (fixture)


def _client():
    from app.main import app
    return TestClient(app, follow_redirects=False)


def _user(prefs, team_role=None):
    from app.db import session_scope
    from app.models import Membership, User
    from app.tenant import unscoped
    email = f"look-{_s.token_hex(3)}@x.example"
    with session_scope() as db, unscoped():
        u = User(sub=f"sub-{email}", email=email, name="Look", prefs=prefs)
        db.add(u)
        db.flush()
        if team_role:
            db.add(Membership(team_id=1, user_id=u.id, role=team_role, printers=None))
        uid = u.id
    return email, uid


def _prefs(uid):
    from app.db import session_scope
    from app.models import User
    from app.tenant import unscoped
    with session_scope() as db, unscoped():
        return db.get(User, uid).prefs


def test_normalize_maps_every_old_look_to_glass_dark():
    from app.services.themes import normalize
    for old in ({"skin": "legacy_farm", "mode": "light"}, {"skin": "openprinthq", "mode": "dark"},
                {"skin": "classic", "mode": "system"}, {"skin": "bogus"}, {"theme": "neon"}, {}, None):
        assert normalize(old) == {"theme": "glass-dark", "reduce_transparency": "auto"}
    assert normalize({"skin": "classic", "other": 1, "reduce_transparency": "on"}) == \
        {"other": 1, "theme": "glass-dark", "reduce_transparency": "on"}


def test_saved_skins_migrate_at_startup():
    """THEME-01: every saved skin and mode becomes the glass-dark theme when the hub starts; other choices stay."""
    from app.db import THEME_MIGRATION, engine, init_db
    _, a = _user({"skin": "openprinthq", "mode": "dark"})
    _, b = _user({"skin": "classic", "mode": "light", "keep": "me"})
    _, c = _user(None)
    with engine().begin() as conn:
        conn.execute(text("DELETE FROM schema_version WHERE v = :v"), {"v": THEME_MIGRATION})
    init_db()
    assert _prefs(a) == {"theme": "glass-dark", "reduce_transparency": "auto"}
    assert _prefs(b) == {"keep": "me", "theme": "glass-dark", "reduce_transparency": "auto"}
    assert _prefs(c) is None
    with engine().begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM schema_version WHERE v = :v"), {"v": THEME_MIGRATION}).scalar() == 1


def test_prefs_api_saves_theme_and_transparency(real_auth):  # noqa: F811
    _, uid = _user({"skin": "legacy_farm", "mode": "dark"}, team_role="member")
    c = as_user(uid, 1)
    assert c.get("/api/me").json()["prefs"] == {"theme": "glass-dark", "reduce_transparency": "auto"}
    r = c.put("/api/me/prefs", json={"theme": "glass-dark", "reduce_transparency": "on"})
    assert r.status_code == 200 and r.json()["prefs"] == {"theme": "glass-dark", "reduce_transparency": "on"}
    assert _prefs(uid) == {"theme": "glass-dark", "reduce_transparency": "on"}
    assert c.put("/api/me/prefs", json={"theme": "legacy_farm"}).status_code == 400
    assert c.put("/api/me/prefs", json={"reduce_transparency": "sometimes"}).status_code == 400
    # an app from before themes still sends a skin: accepted, and the look stays a theme
    r = c.put("/api/me/prefs", json={"skin": "classic", "mode": "light"})
    assert r.status_code == 200 and _prefs(uid) == {"theme": "glass-dark", "reduce_transparency": "on"}


def test_look_needs_proxy_key(monkeypatch):
    from app.config import settings
    email, _ = _user({"skin": "openprinthq", "mode": "dark"})
    c = _client()
    monkeypatch.setattr(settings(), "theme_proxy_key", "")
    assert c.get("/api/theme/look", headers={"x-theme-user": email}).status_code == 204          # off when no key is set
    monkeypatch.setattr(settings(), "theme_proxy_key", "k" * 32)
    assert c.get("/api/theme/look", headers={"x-theme-user": email}).status_code == 204          # no key sent
    assert c.get("/api/theme/look", headers={"x-theme-user": email, "x-theme-proxy-key": "nope"}).status_code == 204
    r = c.get("/api/theme/look", headers={"x-theme-user": email.upper(), "x-theme-proxy-key": "k" * 32})
    assert r.status_code == 200 and r.json() == {"theme": "glass-dark", "reduce_transparency": "auto"}


def test_look_defaults(monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings(), "theme_proxy_key", "k" * 32)
    c = _client()
    h = {"x-theme-proxy-key": "k" * 32}
    r = c.get("/api/theme/look", headers={**h, "x-theme-user": "nobody@x.example"})
    assert r.json() == {"theme": "glass-dark", "reduce_transparency": "auto"}
    email, _ = _user({"theme": "bogus", "reduce_transparency": "bogus"})
    assert c.get("/api/theme/look", headers={**h, "x-theme-user": email}).json() == \
        {"theme": "glass-dark", "reduce_transparency": "auto"}


def test_prefs_keep_how_each_table_is_sorted(real_auth):  # noqa: F811
    _, uid = _user({"theme": "glass-dark"}, team_role="member")
    c = as_user(uid, 1)
    by_printer = [{"by": "printer", "down": False}, {"by": "time", "down": True}]
    assert c.put("/api/me/prefs", json={"tables": {"queue": by_printer}}).status_code == 200
    assert c.put("/api/me/prefs", json={"theme": "glass-dark", "tables": {"files": [{"by": "name"}]}}).status_code == 200
    assert _prefs(uid)["tables"] == {"queue": by_printer, "files": [{"by": "name", "down": False}]}
    assert c.put("/api/me/prefs", json={"tables": {"queue": []}}).json()["prefs"]["tables"] == {"files": [{"by": "name", "down": False}]}
    assert c.put("/api/me/prefs", json={"tables": {"queue": [{"by": "<b>"}]}}).status_code == 422
    c.put("/api/me/prefs", json={"tables": {f"t{i}": [{"by": "name"}] for i in range(60)}})
    assert len(_prefs(uid)["tables"]) == 40


def test_pages_taken_out_of_the_sidebar(real_auth):  # noqa: F811
    """Each person's own, for the hub and the farm, which draw the same list; two pages always stay."""
    _, uid = _user(None, team_role="member")
    c = as_user(uid, 1)
    ids = lambda q="": [i["id"] for g in c.get("/api/nav/v1" + q).json()["groups"] for i in g["items"]]  # noqa: E731
    before = ids()
    assert "orders" in before and "settings" in before
    r = c.put("/api/me/prefs", json={"hidden_pages": ["orders", "quotes", "inventory", "shopping-list", "reports", "settings", "farm"]})
    assert r.status_code == 200 and r.json()["prefs"]["hidden_pages"] == ["inventory", "orders", "quotes", "reports", "shopping-list"]
    d = c.get("/api/nav/v1").json()
    assert "Shop" not in [g["label"] for g in d["groups"]] and "settings" in ids() and "farm" in ids()
    assert d["hidden"] == ["inventory", "orders", "quotes", "reports", "shopping-list"]
    assert ids("?all=true") == before
    c.put("/api/me/prefs", json={"theme": "glass-dark"})                # another choice leaves the list as it was
    assert "orders" not in ids()
    c.put("/api/me/prefs", json={"hidden_pages": []})
    assert ids() == before
    assert c.put("/api/me/prefs", json={"hidden_pages": ["x" * 61]}).status_code == 422


def test_text_size_and_aids_are_one_persons_and_reach_the_farms_pages(real_auth):  # noqa: F811
    """The farm's pages read the look from the menu's data. Who never chose sends nothing, so the farm's own look stands."""
    _, uid = _user(None, team_role="member")
    _, other = _user(None, team_role="member")
    c = as_user(uid, 1)
    assert c.get("/api/nav/v1").json()["look"] == {}
    r = c.put("/api/me/prefs", json={"reduce_transparency": "on", "text_scale": 1.254, "a11y": ["motion", "font", "font"]})
    assert r.status_code == 200 and r.json()["prefs"]["text_scale"] == 1.25 and r.json()["prefs"]["a11y"] == ["font", "motion"]
    assert c.get("/api/nav/v1").json()["look"] == {"reduce_transparency": "on", "text_scale": 1.25, "a11y": ["font", "motion"]}
    c.put("/api/me/prefs", json={"done_sound": True})                   # another choice leaves the look as it was
    assert c.get("/api/nav/v1").json()["look"]["text_scale"] == 1.25
    for bad in ({"text_scale": 3}, {"text_scale": 0.1}, {"a11y": ["<b>"]}, {"a11y": "font"}):
        assert c.put("/api/me/prefs", json=bad).status_code == 422, bad
    assert as_user(other, 1).get("/api/nav/v1").json()["look"] == {}


def test_own_colors_are_saved_and_the_farm_and_laser_get_them(real_auth):  # noqa: F811
    _, uid = _user(None, team_role="member")
    c = as_user(uid, 1)
    look = lambda: c.get("/api/nav/v1").json()["look"]  # noqa: E731
    assert look() == {}
    r = c.put("/api/me/prefs", json={"accent": "#7C3AED", "tint": "#2347c4"})
    assert r.status_code == 200 and r.json()["prefs"]["accent"] == "#7c3aed"
    assert c.get("/api/me").json()["prefs"] == {"theme": "glass-dark", "reduce_transparency": "auto", "accent": "#7c3aed", "tint": "#2347c4"}
    assert look() == {"accent": "#7c3aed", "tint": "#2347c4"}
    # another choice leaves them as they were, and goes along with them
    c.put("/api/me/prefs", json={"reduce_transparency": "on"})
    assert look() == {"reduce_transparency": "on", "accent": "#7c3aed", "tint": "#2347c4"}
    c.put("/api/me/prefs", json={"text_scale": 1.2, "a11y": ["focus"]})
    assert look() == {"reduce_transparency": "on", "text_scale": 1.2, "a11y": ["focus"], "accent": "#7c3aed", "tint": "#2347c4"}
    # empty is the default look again
    assert c.put("/api/me/prefs", json={"accent": "", "tint": ""}).status_code == 200
    assert _prefs(uid)["accent"] == "" and look() == {"reduce_transparency": "on", "text_scale": 1.2, "a11y": ["focus"]}


def test_what_is_not_a_color_is_refused(real_auth):  # noqa: F811
    _, uid = _user({"theme": "glass-dark", "accent": "#7c3aed"}, team_role="member")
    c = as_user(uid, 1)
    for bad in ("red", "#fff", "#12345g", "#1234567", "7c3aed", "#7c3aed;}", "#7c3aed\n", " #7c3aed", "var(--x)", "url(//x.example)", 5, ["#7c3aed"]):
        for k in ("accent", "tint"):
            assert c.put("/api/me/prefs", json={k: bad}).status_code == 422, (k, bad)
    assert _prefs(uid) == {"theme": "glass-dark", "accent": "#7c3aed"}


def test_a_bad_color_in_the_database_never_reaches_a_page():
    from app.services.themes import look, normalize
    p = {"accent": "red;}", "tint": 5, "text_scale": 1}
    assert normalize(p)["accent"] == "" and normalize(p)["tint"] == ""
    assert look(p) == {"reduce_transparency": "auto", "text_scale": 1, "a11y": []}
    assert "accent" not in normalize({"reduce_transparency": "on"})          # saved before colors: stays as it is
