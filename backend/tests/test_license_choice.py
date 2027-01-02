"""Find models: which licenses a search asks each site for, and what comes back."""
import pytest

ANY_RAW = ["CC BY", "CC BY-NC", "CXY-SL"]


def test_wanted():
    from app.services import licensing as li
    assert li.wanted("sellable") is None
    assert li.wanted("any") == li.wanted("") == li.wanted(None) == []
    assert li.wanted("BY, CC0") == ["BY", "CC0"]
    personal = li.wanted("personal")
    assert "BY-NC" in personal and "SDFL" in personal and not set(personal) & set(li.SELLABLE)


def test_creality_licenses(monkeypatch):
    from app.services import licensing as li
    from app.sources import creality as s
    asked = []
    monkeypatch.setattr(s, "api", lambda path, body, acct=None, cache_s=0: asked.append(body["licenses"]) or {})
    s.search("x", None, "downloads", 0, 10)
    s.search("x", [], "downloads", 0, 10)
    s.search("x", li.PERSONAL, "downloads", 0, 10)
    assert set(asked[0]) == {"CC0", "CC BY", "CC BY-SA", "CC BY-ND"} and asked[1] == []
    assert set(asked[2]) == {"CC BY-NC", "CC BY-NC-SA", "CC BY-NC-ND", "CXY-SL"}
    assert s.search("x", ["GPL"], "downloads", 0, 10)["items"] == [] and len(asked) == 3


def test_thingiverse_licenses(monkeypatch):
    from app.services import licensing as li
    from app.sources import thingiverse as s
    names = {1: "Creative Commons - Attribution", 2: "Creative Commons - Attribution - Non-Commercial", 3: "All Rights Reserved"}
    monkeypatch.setattr(s.Client, "get", lambda self, path, cache_s=0, **k: {"total": 3, "hits": [{"id": i} for i in names]})
    monkeypatch.setattr(s.Client, "license_of", lambda self, i: names[i])
    found = lambda lics: [x["id"] for x in s.search("t", "x", lics, "downloads", 0, 20)["items"]]  # noqa: E731
    assert found(None) == ["1"] and found([]) == ["1", "2", "3"] and found(li.PERSONAL) == ["2", "3"]


@pytest.fixture()
def api(env, monkeypatch):
    from fastapi.testclient import TestClient
    from app import sources as srcs
    from app.main import app
    asked = {}
    monkeypatch.setattr(srcs, "search", lambda db, platform, q, lics, sort, offset, limit: asked.update(site=lics) or {
        "total": 3, "items": [{"id": str(i), "title": f"M{i}", "license_raw": raw} for i, raw in enumerate(ANY_RAW)]})
    return TestClient(app), asked


@pytest.mark.parametrize("platform", ["thingiverse", "creality"])
def test_search_follows_the_choice(api, platform):
    c, asked = api
    get = lambda lic: c.get(f"/api/sources/search?platform={platform}{lic}").json()["items"]  # noqa: E731
    assert [x["sellable"] for x in get("")] == [True]                          # as before
    assert [x["sellable"] for x in get("&licenses=any")] == [True, False, False]
    assert asked["site"] == []
    assert [x["sellable"] for x in get("&licenses=personal")] == [False, False]


@pytest.mark.parametrize("platform,label", [("printables", "Printables"), ("makerworld", "MakerWorld")])
def test_some_sites_are_searched_by_the_person(api, platform, label):
    c, asked = api
    d = c.get(f"/api/sources/search?platform={platform}&q=desk lamp").json()
    assert d["items"] == [] and d["by_hand"] and d["open_url"].endswith("=desk%20lamp") and label in d["note"]
    assert not asked


@pytest.mark.parametrize("platform", ["thangs", "myminifactory"])
def test_a_site_nobody_may_search_for_you_says_so(api, platform):
    c, _ = api
    r = c.get(f"/api/sources/search?platform={platform}&q=desk")
    assert r.status_code == 400 and "only people do" in r.json()["detail"]


def test_a_personal_use_model_is_not_sold(env):
    from app.db import session_scope
    from app.models import Model
    from app.services import licensing
    with session_scope() as db:
        m = Model(code="PR-900001", name="Only for me", slug="pr-900001-only-for-me", source="printables", status="ready")
        licensing.apply(m, "BY-NC")
        db.add(m)
        db.flush()
        assert licensing.sale_problems(m)
        db.rollback()
