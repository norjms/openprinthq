"""Adjustable models: what an OpenSCAD script offers, which values are taken, and keeping the result (services/scad.py)."""
import struct

import httpx
import pytest

from app.services import scad

SCRIPT = '''// A name plate
/* [Size] */
// Width of the plate in mm
width = 40; // [10:5:200]
height_mm = 3.5; // 0.1
corner = [2, 4]; // [0:10]
/* [Text] */
// Name on the front
name = "Ada \\"A\\""; //12
style = "round"; // [round:Rounded, square:Square corners]
holes = 2; // [0:None, 2:Two, 4]
lid = true;
/*
 a long comment = 5;
*/
worked_out = width * 2;
/* [Hidden] */
secret = 3;
$fn = 50;
/* [Global] */
gap = 0.2;
module plate() { cube([width, 20, height_mm]); }
late = 9;
plate();
'''


def test_what_a_script_offers():
    got = {p["name"]: p for p in scad.params(SCRIPT)}
    assert list(got) == ["width", "height_mm", "corner", "name", "style", "holes", "lid", "gap"]
    assert got["width"] == {"name": "width", "label": "Width", "note": "Width of the plate in mm", "group": "Size", "value": 40,
                            "min": 10, "step": 5, "max": 200}
    assert got["height_mm"]["label"] == "Height mm" and got["height_mm"]["step"] == 0.1
    assert got["corner"]["value"] == [2, 4] and got["corner"]["max"] == 10
    assert got["name"]["value"] == 'Ada "A"' and got["name"]["max_length"] == 12
    assert got["style"]["options"] == [{"value": "round", "label": "Rounded"}, {"value": "square", "label": "Square corners"}]
    assert [o["value"] for o in got["holes"]["options"]] == [0, 2, 4] and got["holes"]["options"][2]["label"] == "4"
    assert got["gap"]["group"] is None


def test_values_are_checked_and_only_changes_are_sent():
    offered = scad.params(SCRIPT)
    assert scad.clean(offered, {"width": 45, "lid": True, "name": "Bob", "unknown": 1}) == {"width": 45, "name": "Bob"}
    for bad in ({"width": 500}, {"width": "45"}, {"width": True}, {"corner": [1]}, {"corner": [1, 11]}, {"name": "far too long a name"},
                {"style": "oval"}, {"holes": 3}, {"lid": 1}):
        with pytest.raises(scad.ScadError):
            scad.clean(offered, bad)


def stl(width: float) -> bytes:
    tri = struct.pack("<12fH", 0, 0, 1, 0, 0, 0, width, 0, 0, 0, 20, 5, 0)
    return b"\0" * 80 + struct.pack("<I", 1) + tri


@pytest.fixture
def file(env, monkeypatch):
    from fastapi.testclient import TestClient

    from app.config import settings
    from app.db import session_scope
    from app.main import app
    from app.models import Model, ModelFile
    from pathlib import Path
    asked = []

    def post(url, json, timeout):
        asked.append((url, [f["name"] for f in json["files"]], json["values"]))
        if "fail" in json["values"].values():
            return httpx.Response(422, json={"message": "OpenSCAD could not make this model.", "details": "ERROR: line 3"})
        return httpx.Response(200, content=stl(json["values"].get("width", 40)))
    monkeypatch.setattr(scad.httpx, "post", post)
    monkeypatch.setattr(scad.httpx, "get", lambda url, timeout: httpx.Response(200, json={"version": "2021.01"}, request=httpx.Request("GET", url)))
    with session_scope() as db:
        m = db.query(Model).filter(Model.code == "SCAD-1").first()
        if not m:
            m = Model(code="SCAD-1", name="Plate", slug="scad-plate")
            db.add(m)
            db.flush()
            root = Path(settings().library_root) / "scad"
            root.mkdir(parents=True, exist_ok=True)
            for n, text in (("plate.scad", SCRIPT), ("part.scad", "module part(){}"), ("odd'name.scad", "x=1;")):
                (root / n).write_text(text)
                m.files.append(ModelFile(sha256=n, filename=n, kind="other", library_rel=f"scad/{n}"))
            m.files.append(ModelFile(sha256="stl", filename="plate.stl", kind="stl", library_rel="scad/plate.stl"))
            db.flush()
        ids = {f.filename: f.id for f in m.files}
    return TestClient(app), ids, asked


def test_adjusting_and_keeping(file):
    c, ids, asked = file
    d = c.get(f"/api/files/{ids['plate.scad']}/adjust").json()
    assert d["ready"] is True and len(d["params"]) == 8
    assert c.get(f"/api/files/{ids['plate.stl']}/adjust").status_code == 404
    r = c.post(f"/api/files/{ids['plate.scad']}/adjust/preview", json={"values": {"width": 60}})
    assert r.status_code == 200 and r.headers["content-type"] == "model/stl" and r.content == stl(60)
    assert asked[-1][1:] == (["model-to-make.scad", "part.scad"], {"width": 60})          # an odd name isn't sent along
    kept = c.post(f"/api/files/{ids['plate.scad']}/adjust", json={"values": {"width": 60}, "name": " Ada/60.stl "}).json()
    f = kept["file"]
    assert kept["new"] and f["filename"] == "Ada 60.stl" and f["kind"] == "stl"
    assert f["settings"]["adjusted"] == {"from": ids["plate.scad"], "values": {"width": 60}} and f["settings"]["geometry"]["bbox_mm"][0] == 60
    assert c.get(f["download"]).content == stl(60)
    again = c.post(f"/api/files/{ids['plate.scad']}/adjust", json={"values": {"width": 60}, "name": "Other"}).json()
    assert again == {"file": f, "new": False}
    other = c.post(f"/api/files/{ids['plate.scad']}/adjust", json={"values": {"width": 70}, "name": "Ada 60"}).json()
    assert other["file"]["filename"] == "Ada 60 2.stl"


def test_what_went_wrong_is_said(file, monkeypatch):
    c, ids, _ = file
    r = c.post(f"/api/files/{ids['plate.scad']}/adjust/preview", json={"values": {"name": "fail"}})
    assert r.status_code == 422 and r.json()["detail"] == "OpenSCAD could not make this model.\nERROR: line 3"
    assert "at most 200" in c.post(f"/api/files/{ids['plate.scad']}/adjust/preview", json={"values": {"width": 900}}).json()["detail"]
    monkeypatch.setattr(scad.httpx, "post", lambda *a, **k: httpx.Response(404, text="Not found"))
    assert "Update OpenPrintHQ" in c.post(f"/api/files/{ids['plate.scad']}/adjust/preview", json={"values": {}}).json()["detail"]


def test_the_customers_text_from_an_order(file, monkeypatch):
    from app.db import session_scope
    from app.models import FarmJob, Model, Order, OrderLine, Product
    c, ids, asked = file
    url = f"/api/files/{ids['plate.scad']}/adjust"
    assert c.put(f"{url}/order-text", json={"name": "width"}).status_code == 422                 # not a text
    assert c.put(f"{url}/order-text", json={"name": "name"}).json() == {"order_text": "name"}
    assert c.get(url).json()["order_text"] == "name"
    said = [{"name": "Color", "value": "Blue"}, {"name": "Personalization", "value": " The\n Millers "}]
    with session_scope() as db:
        m = db.query(Model).filter(Model.code == "SCAD-1").one()
        p = Product(model_id=m.id, sku="SCAD-SIGN", title="Sign", personalized=True)
        db.add(p)
        db.flush()
        o = Order(channel="etsy", ext_id="s-1", number="S3301", status="processing")
        for i, options in enumerate((said, [{"name": "Text", "value": "Bartholomew Jones"}], [{"name": "Color", "value": "Red"}])):
            o.lines.append(OrderLine(ext_line_id=str(i), sku=p.sku, name="Sign", qty=1, product_id=p.id, options=options))
        db.add(o)
        db.flush()
        oid, lids, before = o.id, [x.id for x in o.lines], db.query(FarmJob).count()

    def lines():
        return [x["make"] for x in next(x for x in c.get("/api/orders").json() if x["id"] == oid)["lines"]]
    first, second, third = lines()
    assert first["text"] == "The Millers" and first["problem"] is None and first["made"] is None and first["file"]["id"] == ids["plate.scad"]
    assert second["problem"] == "Name has room for 12 letters. This text has 17." and third["text"] == ""
    r = c.post(f"/api/orders/{oid}/lines/{lids[1]}/make", json={"values": {"name": "Bartholomew Jones"}})
    assert r.status_code == 422 and "room for 12" in r.json()["detail"]
    r = c.post(f"/api/orders/{oid}/lines/{lids[0]}/make", json={"values": {"name": "The Millers", "width": 55}}).json()
    assert r["file"]["filename"] == "Order S3301 The Millers.stl" and asked[-1][2] == {"width": 55, "name": "The Millers"}
    made = lines()[0]["made"]
    assert made["id"] == r["file"]["id"] and c.get(made["download"]).content == stl(55)
    with session_scope() as db:
        assert db.query(FarmJob).count() == before and not db.get(OrderLine, lids[0]).farm_job_ids                # nothing prints
        assert db.get(OrderLine, lids[0]).file_ref is None
    # The customer's piece is not the product: slicing the model leaves it out, until someone saves the same piece for the model.
    from app.services import slicing
    with session_scope() as db:
        m = db.query(Model).filter(Model.code == "SCAD-1").one()
        assert made["id"] in [f.id for f in m.files]
        try:
            assert made["id"] not in [f.id for f in slicing.choose_sources(m)]
        except ValueError:
            pass                                                              # nothing else in it to slice
        assert [f.id for f in slicing.choose_sources(m, made["id"])] == [made["id"]]
    again = c.post(url, json={"values": {"name": "The Millers", "width": 55}, "name": "Millers sign"}).json()
    assert not again["new"] and again["file"]["id"] == made["id"]
    with session_scope() as db:
        assert made["id"] in [f.id for f in slicing.choose_sources(db.query(Model).filter(Model.code == "SCAD-1").one())]
    # Every line of a product that is made for each buyer waits for its own file, also one whose buyer typed nothing.
    assert all(x["made_each"] for x in next(x for x in c.get("/api/orders").json() if x["id"] == oid)["lines"])
    with session_scope() as db:
        db.query(Product).filter(Product.sku == "SCAD-SIGN").one().personalized = False
    assert not any(x["made_each"] for x in next(x for x in c.get("/api/orders").json() if x["id"] == oid)["lines"])
    c.put(f"{url}/order-text", json={"name": None})
    assert lines()[1] is None and lines()[0]["file"] is None
    assert c.post(f"/api/orders/{oid}/lines/{lids[1]}/make", json={"values": {}}).status_code == 409


def test_letters_the_font_lacks(file, monkeypatch):
    c, ids, _ = file
    seen = []

    def post(url, json, timeout):
        seen.append((url, json))
        return httpx.Response(200, json={"fonts": [{"font": "Liberation Sans", "missing": "漢😀"}]})
    monkeypatch.setattr(scad.httpx, "post", post)
    url = f"/api/files/{ids['plate.scad']}/adjust/letters"
    assert c.post(url, json={"values": {"name": "漢😀"}}).json()["problem"] == "The font Liberation Sans has no 漢 😀. An empty box is drawn there."
    assert seen[0][0].endswith("/letters") and seen[0][1] == {"text": "漢😀", "fonts": [""]}
    assert c.post(url, json={"values": {"width": 60}}).json() == {"problem": None} and len(seen) == 1
    monkeypatch.setattr(scad.httpx, "post", lambda *a, **k: httpx.Response(404, text="Not found"))                 # an older installation
    assert c.post(url, json={"values": {"name": "漢"}}).json() == {"problem": None}


def test_the_fonts_of_a_script():
    source = 'face = "Arial";\nmy_font = "DejaVu Sans:style=Bold"; // 40\nbig = 3;\nmodule m() { text("a", font="Lobster"); text(t, font = my_font); }\n'
    offered = scad.params(source)
    assert scad.fonts(source, offered, {}) == ["DejaVu Sans:style=Bold", "Lobster"]
    assert scad.fonts(source, offered, {"my_font": "Pacifico"}) == ["Pacifico", "Lobster"]
