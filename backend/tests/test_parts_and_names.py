"""Minimum stock from the hub (OPHQ-80) and the letters in a buyer's file name (OPHQ-61)."""
import unicodedata


def test_a_file_name_keeps_its_letters():
    from app.services.quotes import file_name
    assert file_name("Schlüssel & Größe.stl") == "Schlüssel_Größe.stl"
    assert file_name(unicodedata.normalize("NFD", "Café.3mf")) == "Café.3mf"
    assert file_name("花瓶 v2.stl") == "花瓶_v2.stl"
    assert file_name("../../etc/passwd").startswith("_") and "/" not in file_name("a/b\\c.stl")
    assert file_name("???") == "_" and file_name("...") == "model"
    long = file_name("é" * 200 + ".stl")
    assert long.endswith(".stl") and len(long.encode()) <= 160


def test_the_low_stock_of_a_part_is_set_in_the_hub(env, monkeypatch):
    from fastapi.testclient import TestClient

    from app.db import session_scope
    from app.main import app
    from app.models import PartCache
    from app.routers import ops
    told = []
    monkeypatch.setattr(ops, "inventree", lambda: type("I", (), {"update_part": staticmethod(lambda *a: told.append(a))}))
    with session_scope() as db:
        db.add(PartCache(inventree_part_id=8080, name="Nozzle 0.4", in_stock=3, allocated=0))
    c = TestClient(app)
    assert c.patch("/api/inventory/parts/8080", json={"minimum_stock": 4}).json() == {"id": 8080, "minimum_stock": 4}
    assert told == [(8080, {"minimum_stock": 4.0})]
    assert next(p for p in c.get("/api/inventory/parts").json() if p["id"] == 8080)["minimum_stock"] == 4
    assert c.patch("/api/inventory/parts/8080", json={"minimum_stock": -1}).status_code == 422
    assert c.patch("/api/inventory/parts/99999", json={"minimum_stock": 1}).status_code == 404
