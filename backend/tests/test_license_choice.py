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


def test_printables_licenses(monkeypatch):
    from app.services import licensing as li
    from app.sources import printables as s
    asked = []
    monkeypatch.setattr(s, "gql", lambda q, v=None, cache_s=0: asked.append(v["lic"]) or {"searchPrints2": {"totalCount": 0, "items": []}})
    s.search("x", None, "downloads", 0, 10)
    s.search("x", [], "downloads", 0, 10)
    s.search("x", li.PERSONAL, "downloads", 0, 10)
    assert asked[0] == s.SELLABLE_IDS and asked[1] == []
    assert {"3", "4", "6", "13", "16"} <= set(asked[2]) and not set(asked[2]) & set(s.SELLABLE_IDS)
    assert s.search("x", ["ARR"], "downloads", 0, 10)["items"] == [] and len(asked) == 3      # not asked: no ids would mean all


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
    from app.services import makerworld as mw
    asked = {}
    monkeypatch.setattr(srcs, "search", lambda db, platform, q, lics, sort, offset, limit: asked.update(site=lics) or {
        "total": 3, "items": [{"id": str(i), "title": f"M{i}", "license_raw": raw} for i, raw in enumerate(ANY_RAW)]})

    class Site:
        def search(self, q, lics, offset, limit, order):
            asked["mw"] = lics
            return {"total": 3, "hits": [{"id": 11, "title": "A", "license": "BY"}, {"id": 12, "title": "B", "license": "BY-NC"},
                                         {"id": 13, "title": "C", "license": "Standard Digital File License"}]}
    monkeypatch.setattr(mw, "client", lambda db: Site())
    return TestClient(app), asked


@pytest.mark.parametrize("platform", ["printables", "thingiverse", "creality", "makerworld"])
def test_search_follows_the_choice(api, platform):
    c, asked = api
    get = lambda lic: c.get(f"/api/sources/search?platform={platform}{lic}").json()["items"]  # noqa: E731
    assert [x["sellable"] for x in get("")] == [True]                          # as before
    assert [x["sellable"] for x in get("&licenses=any")] == [True, False, False]
    assert (asked["mw"] if platform == "makerworld" else asked["site"]) == []
    assert [x["sellable"] for x in get("&licenses=personal")] == [False, False]
    if platform == "makerworld":
        assert "Standard Digital File License" in asked["mw"] and "SDFL" not in asked["mw"]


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
