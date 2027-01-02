"""Working with the models you have: what a save empties, the Out of supplies list, the answer after a change, and the
signal the model library app waits for."""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import settings
from app.db import session_scope
from app.jobs import HANDLERS
from app.main import app
from app.models import BomFilament, Job, Product


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


def make(c, name: str, **meta) -> int:
    r = c.post("/api/v1/ingest", files=[("meta", (None, json.dumps({"name": name, **meta})))])
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_an_emptied_field_is_empty_after_the_save(c):
    mid = make(c, "Empty me", category="Desk", designer="Robin Example")
    sent = {"summary": "s", "description": "d", "notes": "n", "model_dims": "10 x 10 mm", "print_dims": "20 x 20 mm",
            "source_url": "https://example.com/x"}
    d = c.patch(f"/api/models/{mid}", json=sent).json()
    assert {k: d[k] for k in sent} == sent and d["category"] == "Desk" and d["designer"] == "Robin Example"
    d = c.patch(f"/api/models/{mid}", json={**dict.fromkeys(sent), "category": None, "designer_id": None}).json()
    assert [d[k] for k in sent] == [None] * len(sent) and not d["category"] and d["designer_id"] is None and not d["designer"]
    # What is not sent stays.
    c.patch(f"/api/models/{mid}", json={"category": "Garden"})
    assert c.patch(f"/api/models/{mid}", json={"name": "Renamed"}).json()["category"] == "Garden"


def test_the_answer_to_a_change_is_the_whole_page(c):
    mid = make(c, "Star me")
    before = c.get(f"/api/models/{mid}").json()
    after = c.patch(f"/api/models/{mid}", json={"favorite": True}).json()
    assert after["favorite"] is True and set(after) == set(before)
    assert after["events"] == before["events"] and after["availability"] == before["availability"]


def test_favorites_can_be_listed(c):
    star, plain = make(c, "Listed favorite"), make(c, "No favorite")
    c.patch(f"/api/models/{star}", json={"favorite": True})
    ids = lambda **q: {x["id"] for x in c.get("/api/models", params={"per": 500, **q}).json()["items"]}  # noqa: E731
    assert star in ids(favorite=True) and plain not in ids(favorite=True) and {star, plain} <= ids()


def test_out_of_supplies_counts_every_live_product_not_only_the_first_page(c):
    ids = [make(c, f"Sold out {n:02d}", category="Out of supplies test") for n in range(5)]
    with session_scope() as db:
        for n, i in enumerate(ids):
            p = db.execute(select(Product).where(Product.model_id == i)).scalar()
            p.live = n != 0
            p.filaments[:] = [BomFilament(slot=1, label="Body", material="PLA", color_name="A colour nobody stocks", grams=50)] if n != 4 else []
    try:
        cat = next(x["id"] for x in c.get("/api/categories").json() if x["name"] == "Out of supplies test")
        want = {ids[1], ids[2], ids[3]}
        first = c.get("/api/models", params={"live": True, "attention": "supplies", "category": cat, "per": 2}).json()
        second = c.get("/api/models", params={"live": True, "attention": "supplies", "category": cat, "per": 2, "page": 2}).json()
        assert first["total"] == second["total"] == 3 and len(first["items"]) == 2
        assert {m["id"] for m in first["items"] + second["items"]} == want
        assert want <= {x["model_id"] for x in c.get("/api/stats").json()["live_out_of_supplies"]}
        found = c.get("/api/models", params={"attention": "supplies", "q": "Sold out 02"}).json()
        assert [m["id"] for m in found["items"]] == [ids[2]]
    finally:
        with session_scope() as db:
            for p in db.execute(select(Product).where(Product.model_id.in_(ids))).scalars():
                p.live = False


def test_the_model_library_is_told_to_look_again_without_manyfold():
    signal = Path(settings().library_root) / ".rescan"
    signal.unlink(missing_ok=True)
    with session_scope() as db:
        before = len(db.execute(select(Job).where(Job.kind == "manyfold.link")).all())
        assert HANDLERS["manyfold.rescan"](db, Job(payload={})) == {"requested": True}
        assert len(db.execute(select(Job).where(Job.kind == "manyfold.link")).all()) == before
    assert signal.exists()


def test_pages_are_told_only_what_this_hub_has(c):
    mid = make(c, "Delete me")
    said = c.get(f"/api/models/{mid}/delete-check").json()
    assert said["will_remove"]["manyfold"] is False and said["designer_folder"] is False
    assert c.get("/api/me").json()["folders"] == {"inbox": False, "deltaprints": False}
    assert c.get("/api/licenses").json()["hides_when_ended"] is False
