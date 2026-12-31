"""Adding a model and its files by hand: the form (POST /api/v1/ingest), the Files and Photos tabs, and Replace.
What is stored must be what was sent, each file under a name of its own, and what is left out is said."""
import io
import json
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image as Pic
from sqlalchemy import select

from app.config import settings
from app.db import session_scope
from app.jobs import HANDLERS
from app.main import app
from app.models import Job, Model, ModelFile


def stl(size: float, name: bytes = b"part") -> bytes:
    """One triangle as a binary STL: every size gives as many bytes."""
    import struct
    return (name.ljust(80) + struct.pack("<I", 1)
            + struct.pack("<12fH", 0, 0, 1, 0, 0, 0, size, 0, 0, 0, size, 0, 0))


def png(color: str) -> bytes:
    out = io.BytesIO()
    Pic.new("RGB", (640, 640), color).save(out, "PNG")
    return out.getvalue()


def packed(files: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return out.getvalue()


@pytest.fixture
def c():
    with TestClient(app) as client:
        yield client


def make(c, name: str, *files, **meta) -> dict:
    parts = [("meta", (None, json.dumps({"name": name, **meta})))] + [("files", (n, b)) for n, b in files]
    r = c.post("/api/v1/ingest", files=parts)
    assert r.status_code == 200, r.text
    return r.json()


def add(c, mid: int, *files) -> dict:
    r = c.post(f"/api/models/{mid}/files", files=[("files", (n, b)) for n, b in files])
    assert r.status_code == 200, r.text
    return r.json()


def rows(c, mid: int) -> dict[str, dict]:
    return {f["filename"]: f for f in c.get(f"/api/models/{mid}").json()["files_all"]}


def got(c, f: dict) -> bytes:
    return c.get(f["download"]).content


def test_replace_with_the_same_name_and_size_gives_the_new_contents(c):
    m = make(c, "Replace me", ("part.stl", stl(10)))
    old = rows(c, m["id"])["part.stl"]
    r = c.post(f"/api/files/{old['id']}/replace", files={"file": ("part.stl", stl(20))})
    assert r.status_code == 200 and r.json()["file"] == "part.stl", r.text
    now = rows(c, m["id"])
    assert list(now) == ["part.stl"] and now["part.stl"]["id"] != old["id"]
    assert got(c, now["part.stl"]) == stl(20)
    folder = Path(settings().library_root) / c.get(f"/api/models/{m['id']}").json()["library_rel"]
    assert sorted(p.name for p in folder.glob("*.stl")) == ["part.stl"]
    # Another name: the new one's.
    c.post(f"/api/files/{now['part.stl']['id']}/replace", files={"file": ("part v2.stl", stl(30))})
    assert {n: got(c, f) for n, f in rows(c, m["id"]).items()} == {"part v2.stl": stl(30)}


def test_a_replacement_that_is_refused_leaves_the_old_file_as_it_was(c, monkeypatch):
    m = make(c, "Refused", ("part.stl", stl(11)))
    old = rows(c, m["id"])["part.stl"]
    from app.services import slicing

    def no(*a):
        raise ValueError("no")
    monkeypatch.setattr(slicing, "replace_file", no)
    assert c.post(f"/api/files/{old['id']}/replace", files={"file": ("part.stl", stl(21))}).status_code == 400
    assert {n: got(c, f) for n, f in rows(c, m["id"]).items()} == {"part.stl": stl(11)}


def test_two_files_with_one_name_are_both_kept(c):
    m = make(c, "Twins", ("part.stl", stl(1)), ("part.stl", stl(2)), ("Part.STL", stl(3)))
    add(c, m["id"], ("part.stl", stl(4)), ("plate.gcode.3mf", b"one"), ("plate.gcode.3mf", b"two"))
    f = rows(c, m["id"])
    assert set(f) == {"part.stl", "part (2).stl", "Part (3).STL", "part (4).stl", "plate.gcode.3mf", "plate (2).gcode.3mf"}
    assert [got(c, f[n]) for n in ("part.stl", "part (2).stl", "Part (3).STL", "part (4).stl")] == [stl(1), stl(2), stl(3), stl(4)]
    # The very same file again is not added twice, and that is said.
    again = add(c, m["id"], ("part.stl", stl(2)))
    assert again["added"] == [] and "already in this model" in again["notes"][0]


def test_a_zip_is_unpacked_wherever_it_is_dropped(c):
    z = packed({"files/body.stl": stl(5), "more/body.stl": stl(6), "photo.png": png("red"), "README.txt": b"hi",
                "license.pdf": b"%PDF", "__MACOSX/files/body.stl": b"junk"})
    m = make(c, "From a ZIP", ("all-files.zip", z))
    assert set(rows(c, m["id"])) == {"body.stl", "body (2).stl"}
    d = c.get(f"/api/models/{m['id']}").json()
    assert len(d["images_all"]) == 1 and d["images_all"][0]["role"] == "hero"
    renamed, left = m["notes"]
    assert "README.txt" in left and "license.pdf" in left and "body.stl is kept as body (2).stl" in renamed
    other = make(c, "Completed later")
    r = add(c, other["id"], ("all-files.zip", z))
    assert len(r["added"]) == 2 and r["photos"] == 1 and "license.pdf" in r["notes"][1]
    assert set(rows(c, other["id"])) == {"body.stl", "body (2).stl"}
    bad = add(c, other["id"], ("broken.zip", b"not a zip"))
    assert bad["added"] == [] and "not a readable ZIP" in bad["notes"][0]


def test_every_file_left_out_is_named(c):
    m = make(c, "A mix", ("part.stl", stl(7)), ("part.amf", b"x"), ("manual.pdf", b"%PDF"), ("bad.jpg", b"not a picture"))
    assert set(rows(c, m["id"])) == {"part.stl"}
    said = " | ".join(m["notes"])
    assert "part.amf was left out: AMF" in said and "manual.pdf was left out" in said and "bad.jpg was left out" in said
    history = json.dumps(c.get(f"/api/models/{m['id']}").json()["events"])
    assert "manual.pdf" in history
    r = c.post(f"/api/models/{m['id']}/images", files=[("files", ("x.png", png("blue"))), ("files", ("y.jpg", b"no"))])
    assert len(r.json()["added"]) == 1 and "y.jpg" in r.json()["notes"][0]


def test_files_added_by_hand_get_what_an_import_gets(c):
    m = make(c, "Weigh me", ("part.stl", stl(8)))

    def queued(mid: int) -> set[str]:
        with session_scope() as db:
            return {j.kind for j in db.execute(select(Job).where(Job.ref.like(f"model:{mid}%"))).scalars()}
    assert "model.new_files" in queued(m["id"])
    later = make(c, "Weigh me later")
    assert "model.new_files" not in queued(later["id"])
    add(c, later["id"], ("part.stl", stl(9)))
    assert "model.new_files" in queued(later["id"])
    with session_scope() as db:
        assert HANDLERS["model.new_files"](db, Job(payload={"model_id": later["id"]})) == {"files": 1}
    assert "model.estimate_filament" in queued(later["id"])


def test_a_wrong_value_from_a_script_gets_a_clear_answer(c):
    for meta, says in ({"price": "cheap"}, "price must be a number"), ({"grams": [1]}, "grams must be a number"), ({"price": -1}, "price"):
        r = c.post("/api/v1/ingest", json={"name": "Wrong", **meta})
        assert r.status_code == 400 and says in r.json()["detail"]
    assert c.post("/api/v1/ingest", data={"meta": "{oops"}, files=[("files", ("a.stl", b"x"))]).status_code == 400
    up = [{"filename": "a/..", "data": ""}]
    r = c.post("/api/v1/ingest", json={"name": "Wrong", "images_b64": up})
    assert r.status_code == 400 and "not a name for a file" in r.json()["detail"]
    assert c.post("/api/v1/ingest", json=["name"]).status_code == 400
    assert c.post("/api/v1/ingest", content=b"{oops", headers={"Content-Type": "application/json"}).status_code == 400
    with session_scope() as db:
        assert not db.execute(select(Model).where(Model.name == "Wrong")).first()


def test_a_file_on_disk_that_the_hub_does_not_know_is_not_written_over(c):
    m = make(c, "Someone's folder", ("part.stl", stl(12)))
    folder = Path(settings().library_root) / c.get(f"/api/models/{m['id']}").json()["library_rel"]
    (folder / "mine.stl").write_bytes(b"put here by hand")
    add(c, m["id"], ("mine.stl", stl(13)))
    assert (folder / "mine.stl").read_bytes() == b"put here by hand"
    assert got(c, rows(c, m["id"])["mine (2).stl"]) == stl(13)
    with session_scope() as db:
        paths = [f.library_rel for f in db.execute(select(ModelFile).where(ModelFile.model_id == m["id"])).scalars()]
    assert len(set(paths)) == len(paths) == 2
