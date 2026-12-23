"""The shopping list: which filament it names for a need, and where to buy it."""


def _need(material, color=None, hx=None, fid=None):
    from app.services.availability import FilamentNeed
    return FilamentNeed(material, color, hx, fid)


def _cat(*rows):
    from app.models import FilamentCatalog
    return [FilamentCatalog(filament_id=i, vendor=v, name=n, material=m, color_hex=h) for i, v, n, m, h in rows]


HOME = [(15, "Bambu Lab", "Aero Black", "PLA", "#000000"), (16, "Bambu Lab", "Alpine Green Sparkle", "PLA", "#4F6A5A"),
        (19, "Bambu Lab", "PLA Basic", "PLA", "#000000"), (21, "Snapmaker", "PLA Matte", "PLA", "#000000"),
        (22, "Bambu Lab", "PLA Basic", "PLA", "#1C1C1C"), (30, "Snapmaker", "PLA SnapSpeed", "PLA", "#080A0D")]


def test_same_kind_before_the_first_that_fits():
    from app.services.availability import best_filament
    cat = _cat(*HOME)
    assert best_filament(_need("PLA Basic", "Black", "#000000"), cat).filament_id == 19       # not Aero Black, the first one
    assert best_filament(_need("PLA Matte", "Charcoal", "#000000"), cat).filament_id == 21
    assert best_filament(_need("PLA", "Black", "#000000"), cat).filament_id == 19


def test_closest_color_of_several():
    from app.services.availability import best_filament
    cat = _cat((1, "A", "Teal", "PETG", "#5FA79A"), (2, "B", "Sage", "PETG", "#7DB5A2"), (3, "C", "Mint", "PETG", "#8AC5B4"))
    assert best_filament(_need("PETG", "Sage", "#7FB7A4"), cat).filament_id == 2


def test_the_linked_one_wins():
    from app.services.availability import best_filament
    assert best_filament(_need("PLA Basic", "Black", "#000000", fid=21), _cat(*HOME)).filament_id == 21
    assert best_filament(_need("PLA Basic", "Black", "#000000", fid=999), _cat(*HOME)).filament_id == 19   # gone: by color


def test_no_good_match():
    from app.services.availability import best_filament
    cat = _cat(*HOME)
    assert best_filament(_need("PLA Basic", "Dark Gray", "#545454"), cat) is None             # only a sparkle one is near
    assert best_filament(_need("PETG", "Sage", "#7FB7A4"), _cat((5, "ANYCUBIC", "Purple", "PETG", "#6A6DCD"))) is None
    assert best_filament(_need("PETG", "Black", "#000000"), cat) is None                      # another material
    assert best_filament(_need("PLA"), cat) is None                                           # any color would do


def test_by_name_when_no_color_is_on_record():
    from app.services.availability import best_filament
    cat = _cat((1, "A", "Forest Green", "PLA", None), (2, "B", "Green", "PLA", None))
    assert best_filament(_need("PLA", "Forest green"), cat).filament_id == 1


def test_shop():
    from app.services.availability import shop_of
    assert shop_of("https://www.shop.example/petg-sage") == {"name": "shop.example", "link": "https://www.shop.example/petg-sage"}
    assert shop_of(None) is None and shop_of("ask Bob") is None and shop_of("javascript:alert(1)") is None


def test_list_and_csv(env):
    import csv
    import io
    from fastapi.testclient import TestClient
    from sqlalchemy import delete
    from app.db import session_scope
    from app.main import app
    from app.models import BomFilament, FilamentCatalog, Model, Product
    with session_scope() as db:
        db.add_all(_cat((901, "Aero Co", "Aero Sage", "PETG", "#7FB7A4"), (902, "Good Co", "Sage", "PETG", "#7DB5A2")))
        db.flush()
        for f in db.query(FilamentCatalog).filter(FilamentCatalog.filament_id == 902):
            f.url = "https://good.example/sage"
        m = Model(code="AP-9901", name="List test", slug="ap-9901-list-test", source="own", status="ready")
        db.add(m)
        db.flush()
        p = Product(model_id=m.id, sku="LIST-1", title="List test", live=True, target_buffer=2, color_mode="single")
        p.filaments.append(BomFilament(slot=1, label="Body", material="PETG", color_name="Sage", color_hex="#7FB7A4", grams=100, waste_pct=0))
        p.filaments.append(BomFilament(slot=2, label="Lid", material="PETG", color_name="Coral", color_hex="#FF7F50", grams=100, waste_pct=0))
        db.add(p)
        mid = m.id
    try:
        c = TestClient(app)
        rows = {f["label"]: f for f in c.get("/api/planner").json()["filament"]}
        assert rows["Sage PETG"]["catalog"]["name"] == "Sage" and rows["Sage PETG"]["shop"]["name"] == "good.example"
        assert rows["Coral PETG"]["catalog"] is None and rows["Coral PETG"]["shop"] is None
        out = {r["item"]: r for r in csv.DictReader(io.StringIO(c.get("/api/planner.csv").text))}
        assert (out["Sage PETG"]["product"], out["Sage PETG"]["supplier"], out["Sage PETG"]["link"]) == ("Good Co Sage", "good.example", "https://good.example/sage")
        assert (out["Coral PETG"]["product"], out["Coral PETG"]["supplier"]) == ("", "")
    finally:
        with session_scope() as db:
            db.delete(db.get(Model, mid))
            db.execute(delete(FilamentCatalog).where(FilamentCatalog.filament_id.in_((901, 902))))
