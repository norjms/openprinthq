"""Loose files: the farm's files beside the models, and making a model from them (routers/loose_files.py)."""
import contextlib
import io

import pytest
from fastapi.testclient import TestClient

STL = b"solid clip\nendsolid clip\n"


def _png():
    from PIL import Image
    b = io.BytesIO()
    Image.new("RGB", (640, 480), (20, 120, 60)).save(b, "PNG")
    return b.getvalue()


class _Answer:
    def __init__(self, body, kind, status=200):
        self.content, self.headers, self.status_code = body, {"content-type": kind}, status

    def iter_bytes(self, n):
        yield self.content


class FakeFarm:
    def __init__(self):
        self.files = {71: ("cable_clip+v2.stl", STL), 72: ("cable clip lid.stl", STL + b" "), 73: ("sliced.gcode.3mf", b"PK"), 74: ("bracket.stl", STL + b"  ")}
        self.client = self
        self.uploaded = []

    def e(self, method, path, **kw):
        assert (method, path) == ("GET", "/library/files?include_root=false")
        return [{"id": i, "filename": n} for i, (n, _) in self.files.items()]

    @contextlib.contextmanager
    def stream(self, method, path):
        yield _Answer(self.files[int(path.split("/")[-2])][1], "application/octet-stream")

    def request(self, method, path, **kw):
        return _Answer(_png(), "image/png")

    def upload_file(self, path, filename=None):
        self.uploaded.append((filename, open(path, "rb").read()))
        return {"uuid": "75", "id": 75, "filename": filename}


@pytest.fixture
def fake(env, monkeypatch):
    from app.routers import loose_files
    f = FakeFarm()
    monkeypatch.setattr(loose_files, "farm_client", lambda: f)
    return f


def _client():
    from app.main import app
    return TestClient(app)


def _as(monkeypatch, *perms):
    """The tests' signed-in person with only these permissions."""
    from app import auth
    real = auth._perms
    monkeypatch.setattr(auth, "_perms", lambda p: real(list(perms)))


def test_loose_files_and_a_model_from_two_of_them(fake):
    c = _client()
    d = c.get("/api/farm/files").json()
    assert d["loose"] == 4 and d["in_models"] == {} and d["may"] == {"make_model": True, "upload": True}
    r = c.post("/api/farm/files/make-model", json={"file_ids": [71, 72]})
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["name"] == "cable clip v2" and m["files"] == 2
    d = c.get("/api/farm/files").json()
    assert d["loose"] == 2 and set(d["in_models"]) == {"71", "72"} and d["in_models"]["71"]["model_id"] == m["model_id"]
    full = c.get(f"/api/models/{m['model_id']}").json()
    # The farm's own ids are kept, so nothing is uploaded again; there is a picture; nothing sells before the license is set.
    assert sorted(f["farm_file_ref"] for f in full["files_all"]) == ["71", "72"] and full["images_all"]
    assert full["license_code"] == "UNKNOWN"
    pid = full["product"]["id"]
    assert "does not allow selling" in c.post(f"/api/products/{pid}/push").json()["detail"]
    # A file that is in a model already, and one the farm no longer has.
    again = c.post("/api/farm/files/make-model", json={"file_ids": [72, 74]})
    assert again.status_code == 409 and "already belongs to" in again.json()["detail"]
    assert c.post("/api/farm/files/make-model", json={"file_ids": [999]}).status_code == 404
    assert c.post("/api/farm/files/make-model", json={"file_ids": []}).status_code == 422
    named = c.post("/api/farm/files/make-model", json={"file_ids": [74], "name": " Shelf bracket "}).json()
    assert named["name"] == "Shelf bracket"


def test_a_failed_download_leaves_no_model(fake, monkeypatch):
    from app.db import session_scope
    from app.models import Model
    from sqlalchemy import func, select

    def count():
        with session_scope() as db:
            return db.execute(select(func.count(Model.id))).scalar()

    @contextlib.contextmanager
    def gone(method, path):
        yield _Answer(b"", "text/plain", 500)
    before = count()
    monkeypatch.setattr(fake, "stream", gone)
    assert _client().post("/api/farm/files/make-model", json={"file_ids": [73]}).status_code == 502
    assert count() == before


def test_the_farm_not_answering_is_not_an_error_page(fake, monkeypatch):
    from app.clients.base import ApiError

    def down(*a, **k):
        raise ApiError("openprinthq", None, "ConnectError")
    monkeypatch.setattr(fake, "e", down)
    assert _client().get("/api/farm/files").json()["loose"] is None
    assert _client().post("/api/farm/files/make-model", json={"file_ids": [71]}).status_code == 502


def test_upload_goes_to_the_farm(fake):
    c = _client()
    r = c.post("/api/farm/files", files={"file": ("..\\x\\part.stl", STL, "model/stl")})
    assert r.status_code == 200 and r.json()["id"] == "75" and fake.uploaded == [("part.stl", STL)]
    for name in ("part.bgcode", "part.g"):                                    # as the farm's own Loose files page takes them
        assert c.post("/api/farm/files", files={"file": (name, b"GCDE", "x/y")}).status_code == 200
    assert c.post("/api/farm/files", files={"file": ("run.exe", b"MZ", "x/y")}).status_code == 400


def test_who_may(fake, monkeypatch):
    _as(monkeypatch, "view")
    c = _client()
    assert c.get("/api/farm/files").json()["may"] == {"make_model": False, "upload": False}
    assert c.post("/api/farm/files/make-model", json={"file_ids": [71]}).status_code == 403
    assert c.post("/api/farm/files", files={"file": ("a.stl", STL, "model/stl")}).status_code == 403
