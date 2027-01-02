"""Sealed rolls, spools running low, what the queue needs, the shopping list, your own codes and label sizes."""
import io

import pytest

from test_mobile_api import H, _client
from test_mobile_control import farm, key  # noqa: F401    the stand-in farm and an API key

M = "/api/mobile/v1"


@pytest.fixture
def clean(env):
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import Alert, FarmJob, OwnCode, SpoolCache, SpoolMark

    def wipe():
        with session_scope() as db:
            for t in (SpoolCache, SpoolMark, OwnCode, FarmJob):
                db.query(t).delete()
            db.query(Alert).filter(Alert.kind.in_(("filament_low", "filament_short"))).delete()
            for k in ("filament_told", "filament_wanted", "filament_low_g", "label_address", "spool_archive", "spools_archived", "filament_low_quiet"):
                set_setting(db, k, None)
    wipe()
    yield
    wipe()


def _spool(i, g, sealed=False, fid=None, hx="#000000", name="Black", material="PLA", vendor="Acme"):
    from app.models import SpoolCache
    return SpoolCache(spool_id=i, filament_id=fid, vendor=vendor, name=name, material=material, color_hex=hx, remaining_g=g,
                      spool_weight_g=1000, sealed=sealed, archived=False)


def _job(ext, plan, orders=(), status="queued", name=None):
    from app.models import FarmJob
    return FarmJob(external_id=str(ext), name=name or f"Job {ext}", status=status, fil_plan=plan, order_refs=list(orders))


def _alerts(db, kind, state="open"):
    from app.models import Alert
    return db.query(Alert).filter(Alert.kind == kind, Alert.state == state).all()


def test_low_only_without_a_sealed_roll(clean):
    from app.db import session_scope
    from app.services import filament_stock as fs
    with session_scope() as db:
        db.add_all([_spool(1, 100, fid=5), _spool(2, 1000, True, fid=5), _spool(3, 90, name="Red", hx="#FF0000"), _spool(4, 800, name="Red", hx="#FF0000")])
        db.flush()
        assert [s.spool_id for s in fs.low_spools(db)] == [3]        # an opened spool of the same red doesn't count as a sealed one
        assert [s.spool_id for s in fs.low_spools(db, 95)] == [3]
        assert fs.low_spools(db, 50) == []


def test_low_alert_names_printer_and_slot_once(clean):
    from app.db import session_scope
    from app.services import filament_stock as fs
    slots = [{"spool_id": 1, "printer": "H2D", "slot": "AMS A slot 2"}, {"spool_id": 2, "printer": "P1S", "slot": "AMS B slot 1"}]
    with session_scope() as db:
        db.add_all([_spool(1, 400, fid=5), _spool(2, 80, fid=6)])
        db.flush()
        fs.check(db, slots)
        assert _alerts(db, "filament_low") == []                    # low before the hub ever looked: no news
        db.query(type(_spool(1, 1))).filter_by(spool_id=1).one().remaining_g = 120
        db.flush()
        fs.check(db, slots)
        fs.check(db, slots)
        a, = _alerts(db, "filament_low")
        assert a.title == "H2D AMS A slot 2: filament is running low" and "120 g of Acme PLA Black" in a.message and a.count == 1
        fs.check(db, None)                                           # the farm didn't answer: nothing is closed
        assert len(_alerts(db, "filament_low")) == 1
        db.add(_spool(9, 1000, True, fid=5))                         # a sealed one arrived
        db.flush()
        fs.check(db, slots)
        assert _alerts(db, "filament_low") == [] and len(_alerts(db, "filament_low", "resolved")) == 1


def test_queue_needs_more_than_there_is(clean):
    from app.db import session_scope
    from app.services import filament_stock as fs
    with session_scope() as db:
        db.add_all([_spool(1, 500), _spool(2, 2000, name="Red", hx="#FF0000")])
        db.flush()
        fs.check(db, None)
        db.add_all([_job(1, [{"type": "PLA", "color": "000000", "g": 300}]), _job(2, [{"type": "PLA", "color": "050505", "g": 350}], orders=["9"]),
                    _job(3, [{"type": "PLA", "color": "ff0000", "g": 700}]), _job(4, [{"type": "PLA", "color": "000000", "g": 900}], status="completed")])
        db.flush()
        short = fs.queue_short(db)
        assert {x["short_g"] for x in short} == {150} and all(x["have_g"] == 500 for x in short)
        fs.check(db, None)
        assert _alerts(db, "filament_short") and "Not enough PLA" in _alerts(db, "filament_short")[0].title
        db.add(_spool(5, 1000))
        db.flush()
        fs.check(db, None)
        assert _alerts(db, "filament_short") == []


def test_shopping_list_has_the_queue_and_what_was_asked_for(clean):
    from app.db import session_scope
    from app.kv import set_setting
    with session_scope() as db:
        db.add_all([_spool(1, 500), _job(1, [{"type": "PLA", "color": "000000", "g": 700}], name="Vase"),
                    _job(2, [{"type": "PLA", "color": "000000", "g": 5000}], orders=["9"])])
        set_setting(db, "filament_wanted", [{"material": "PLA", "color": "#010101", "grams": 50, "for": "Vase waits", "by": "Ann"},
                                            {"material": "PETG", "color": "#00FF00", "grams": 20, "for": "Clip waits", "by": "Bo"}])
    c = _client()
    rows = {f["key"]: f for f in c.get("/api/planner").json()["filament"]}
    black = rows["PLA|#000000|"]
    assert (black["required_g"], black["short_g"], black["buy_spools"]) == (700, 200, 1) and black["used_by"] == ["Print queue: Vase"]
    # Orders left by other tests can have a black row of their own; the wish joins one black row, not a new one.
    assert [w["by"] for f in rows.values() if f["material"] == "PLA" for w in f["wanted"]] == ["Ann"] and "PLA|#010101|" not in rows
    green = rows["PETG|#00FF00|"]
    assert green["short_g"] == 0 and green["buy_spools"] == 1 and green["wanted"][0]["index"] == 1
    assert "Clip" not in c.get("/api/planner.csv").text and "PETG" in c.get("/api/planner.csv").text
    assert c.delete("/api/alerts/filament-wanted/1").status_code == 200
    assert "PETG|#00FF00|" not in {f["key"] for f in c.get("/api/planner").json()["filament"]}


def test_sealed_until_it_is_opened(farm, key, clean):  # noqa: F811
    c, (_, fake) = _client(), farm
    fake.spools[22] = fake._spool(22, 10, 1000)
    d = c.get(f"{M}/scan/S22", headers=H(key)).json()
    assert d["spool"]["sealed"] is True and d["actions"][0] == "open"
    assert c.get(f"{M}/spools/21", headers=H(key)).json()["sealed"] is False
    r = c.post(f"{M}/spools/22/open", headers=H(key), json={})
    assert r.status_code == 200 and r.json()["sealed"] is False and r.json()["opened_at"]
    assert "open" not in c.get(f"{M}/scan/S22", headers=H(key)).json()["actions"]
    assert c.post(f"{M}/spools/22/open", headers=H(key), json={"opened": False}).json()["sealed"] is True
    assert c.post(f"{M}/spools/999/open", headers=H(key), json={}).status_code == 404


def test_a_code_of_your_own(farm, key, clean):  # noqa: F811
    c, url = _client(), "https://swatches.example/s/42?x=1"
    from urllib.parse import quote
    scan = lambda code: c.get(f"{M}/scan/{quote(code, safe='')}", headers=H(key)).json()  # noqa: E731
    d = scan(url)
    assert d["kind"] == "unknown" and d["actions"] == ["link"] and d["code"] == url
    r = c.post(f"{M}/codes", headers=H(key), json={"code": url, "filament_id": 10})
    assert r.status_code == 200, r.text
    d = scan(url)
    assert d["kind"] == "barcode" and d["lookup"]["match"]["id"] == 10 and [s["id"] for s in d["spools"]] == [21] and d["subtitle"] == "1 spool, 600 g"
    assert c.post(f"{M}/codes", headers=H(key), json={"code": url, "spool_id": 21}).status_code == 200      # it moved to a spool
    d = scan(url)
    assert d["kind"] == "spool" and d["spool"]["id"] == 21
    assert c.post(f"{M}/codes", headers=H(key), json={"code": "NFC:04A1B2C3", "spool_id": 21}).status_code == 200
    rows = c.get(f"{M}/codes", headers=H(key)).json()["codes"]
    assert len(rows) == 2 and rows[0]["title"].endswith("spool S21")
    for bad in ({"code": "S21", "spool_id": 21}, {"code": "x1"}, {"code": "x1", "spool_id": 1, "filament_id": 1}, {"code": "x1", "filament_id": 999}):
        assert c.post(f"{M}/codes", headers=H(key), json=bad).status_code == 422, bad
    assert c.delete(f"{M}/codes/{rows[0]['id']}", headers=H(key)).status_code == 200
    assert scan("NFC:04A1B2C3")["kind"] == "unknown"


def test_a_deleted_spool_leaves_nothing_to_the_next_one_with_its_number(farm, key, clean):  # noqa: F811
    from datetime import datetime, timedelta, timezone
    c, (_, fake) = _client(), farm
    fake.spools[22] = fake._spool(22, 10, 1000)
    assert c.post(f"{M}/spools/22/open", headers=H(key), json={}).json()["sealed"] is False
    assert c.post(f"{M}/codes", headers=H(key), json={"code": "NFC:04A1B2C3", "spool_id": 22}).status_code == 200
    scan = lambda: c.get(f"{M}/scan/NFC:04A1B2C3", headers=H(key)).json()  # noqa: E731
    assert scan()["kind"] == "spool"
    del fake.spools[22]
    d = scan()
    assert (d["kind"], d["actions"], d["subtitle"]) == ("unknown", ["link"], "It stood for a spool that was deleted")
    # Spoolman gives the number to the next roll: a sealed one, and not the one the tag was put on.
    fake.spools[22] = {**fake._spool(22, 10, 1000), "created_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()}
    s = c.get(f"{M}/spools/22", headers=H(key)).json()
    assert s["sealed"] is True and s["opened_at"] is None and scan()["kind"] == "unknown"
    # Linked again, it stands for the new one.
    fake.spools[22]["created_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert c.post(f"{M}/codes", headers=H(key), json={"code": "NFC:04A1B2C3", "spool_id": 22}).status_code == 200
    assert scan()["kind"] == "spool"


def test_a_list_that_could_not_be_read_is_not_an_empty_one(farm, key, clean, monkeypatch):  # noqa: F811
    from app.services import filaments
    c = _client()
    ask = lambda more="": c.get(f"{M}/filaments?q=acme{more}", headers=H(key)).json()  # noqa: E731
    monkeypatch.setattr(filaments, "spoolmandb", lambda refresh=False: [])
    assert ask()["catalog_ok"] is False and ask("&catalog=false")["catalog_ok"] is True
    monkeypatch.setattr(filaments, "spoolmandb", lambda refresh=False: [{"id": "x", "manufacturer": "Other", "material": "PLA", "name": "Red"}])
    assert ask()["catalog_ok"] is True


def test_the_link_to_spoolman_only_where_a_browser_can_open_it(monkeypatch):
    from app.routers import ops
    from app.services import connections
    for cfg, page in (({"url": "http://ahi-hub-1-spoolman:8000"}, None), ({}, None), (None, None),
                      ({"url": "http://192.168.1.9:7912"}, "http://192.168.1.9:7912"),
                      ({"url": "http://spoolman:8000", "public_url": "https://spools.example.com"}, "https://spools.example.com")):
        monkeypatch.setattr(connections, "get", lambda kind, team_id=None, required=True, cfg=cfg: cfg)
        assert ops.spoolman_page() == page


def test_a_tag_on_a_place_and_a_tag_on_a_spool(farm, key, clean):  # noqa: F811
    c, fake = _client(), farm[1]
    scan = lambda code: c.get(f"{M}/scan/{code}", headers=H(key)).json()  # noqa: E731
    learn = lambda **b: c.post(f"{M}/codes", headers=H(key), json=b)  # noqa: E731
    slot = next(x for x in fake.locations if x["kind"] == "ams_slot")
    r = learn(code="NFC:30488C39", location_code=slot["code"].lower())        # a blank card: only its own number is used
    assert r.status_code == 200 and r.json()["location_code"] == slot["code"] and r.json()["title"] == slot["name"]
    d = scan("NFC:30488C39")
    assert d["kind"] == "ams_slot" and d["code"] == slot["code"] and "assign" in d["actions"]
    r = learn(code="NFC:30488C40", printer="H2D", ams_id=slot["ams_id"], tray_id=slot["tray_id"])     # from the app's list of slots
    assert r.status_code == 200 and r.json()["location_code"] == slot["code"], r.text
    assert learn(code="NFC:30488C40", printer="H2D", ams_id=77, tray_id=0).status_code == 404
    # Both tags of a spool lead to it, also by the longer number an AMS gives a Bambu tag. Nobody had to link them.
    fake.spools[21].update(tag_uid="3CB5D6E400000100", tag_uids=["3CB5D6E400000100", "04C97A9EE42A81", "04CE7A9EE42A81"])
    for uid in ("04C97A9EE42A81", "04CE7A9EE42A81", "3CB5D6E4"):
        assert scan(f"NFC:{uid}")["spool"]["id"] == 21, uid
    assert scan("NFC:04FFFFFFFFFFFF")["kind"] == "unknown"
    for bad in ({"code": "NFC:04CE7A9EE42A81", "location_code": slot["code"]}, {"code": "x1", "location_code": "S21"},
                {"code": "x1", "spool_id": 21, "location_code": slot["code"]}):
        assert learn(**bad).status_code == 422, bad
    fake.locations.remove(slot)                                      # the place is deleted: its tag can be linked again
    d = scan("NFC:30488C39")
    assert (d["kind"], d["code"], d["actions"]) == ("unknown", "NFC:30488C39", ["link"])


def test_a_toolhead_goes_by_its_number():
    from app.services.spool_library import slot_label, toolheads
    u1 = {"connection_type": "klipper", "model": "Snapmaker U1", "nozzle_count": 1}
    assert slot_label(255, 1, 1, toolheads(u1)) == "Toolhead 2" and slot_label(255, 0, 1, toolheads({"connection_type": "klipper"})) == "External"
    assert toolheads({"model": "H2D", "nozzle_count": 2}) == toolheads(None) == 0 and slot_label(255, 1, 2, 0) == "External right"


def test_the_units_of_a_hotend_rack_have_their_names():
    from app.services.phone_controls import ams_type
    from app.services.spool_library import has_rack, slot_label
    assert [slot_label(32, 4), slot_label(33, 1), slot_label(2, 0), slot_label(128, 0)] == ["AMS 3H slot 5", "AMS-B slot 2", "AMS C slot 1", "HT 1"]
    assert [slot_label(255, t, 2, 0, has_rack({"model": "N10"})) for t in (1, 0, 2, 8)] == ["External H1", "External H2", "External H9", "External H3"]
    assert has_rack({"model": "P3C"}) and not has_rack({"model": "H2C"}) and not has_rack(None)
    assert [ams_type(x, None) for x in (0, 32, 33, 128)] == [1, 6, 7, 4]


def test_label_sizes_and_address(farm, key, clean):  # noqa: F811
    from PIL import Image
    from app.services import labels as L
    c, one = _client(), [{"kind": "spool", "id": 21}]
    r = c.post(f"{M}/labels", headers=H(key), json={"targets": one, "format": "png_50x30"})
    assert r.status_code == 200 and Image.open(io.BytesIO(r.content)).size == (591, 354)
    r = c.post(f"{M}/labels", headers=H(key), json={"targets": one * 3, "format": "pdf_50x25.4"})
    assert r.content[:4] == b"%PDF" and r.content.count(b"/Type /Page\n") == 3      # one label on each page
    for bad in ("png_5x30", "pdf_300x20", "png_30", "gif_30x30"):
        assert c.post(f"{M}/labels", headers=H(key), json={"targets": one, "format": bad}).status_code == 422, bad
    assert c.get(f"{M}/labels/address", headers=H(key)).json() == {"address": L.public_base(), "own": L.public_base()}
    assert L.clean_base("hub.lan:8443/") == "https://hub.lan:8443" and L.clean_base("") is None and L.clean_base(L.public_base()) is None
    for bad in ("https://a.b/path", "ftp://a.b", "https://u@a.b", "a b"):
        with pytest.raises(L.LabelError):
            L.clean_base(bad)
    from app.db import session_scope
    from app.kv import set_setting
    from app.routers.mobile_control import _items
    with session_scope() as db:
        set_setting(db, "label_address", "http://hub.lan")
    with session_scope() as db:
        assert _items(db, one)[0]["base"] == "http://hub.lan"


def test_used_up_spools_go_to_the_archive_by_themselves(clean, monkeypatch):
    from app.db import session_scope
    from app.kv import set_setting
    from app.models import SpoolCache
    from app.services import filament_stock as fs
    from app.services import spool_library as lib
    gone = []
    monkeypatch.setattr(lib, "_ophq", lambda: type("C", (), {"lib_archive": lambda self, i: gone.append(i)})())
    slots = [{"spool_id": 2, "printer": "H2D", "slot": "AMS A slot 2"}]
    with session_scope() as db:
        no_weight = _spool(4, 0)
        no_weight.spool_weight_g = None
        db.add_all([_spool(1, 4), _spool(2, 0), _spool(3, 6), no_weight])
        db.flush()
        assert fs.archive_empty(db, slots) == []                     # off until someone turns it on
        set_setting(db, "spool_archive", {"on": True, "g": 5})
        assert fs.archive_empty(db, None) == []                      # the farm didn't say what is loaded
        assert fs.archive_empty(db, slots) == [1] == gone            # 2 is loaded, 3 has more, 4 was never weighed
        assert db.query(SpoolCache).filter_by(spool_id=1).count() == 0
        back = _spool(1, 4)
        db.add(back)                                                 # someone took it out of the archive
        db.flush()
        assert fs.archive_empty(db, slots) == []
        back.remaining_g = 900                                       # filled again, and used up again
        db.flush()
        fs.archive_empty(db, slots)
        back.remaining_g = 1
        db.flush()
        assert fs.archive_empty(db, slots) == [1]


def test_the_archive_rule_is_a_setting(clean, key):
    c = _client()
    assert (c.get("/api/farm/settings").json()["spool_archive"], c.get("/api/farm/settings").json()["spool_archive_g"]) == (False, 5)
    s = c.put("/api/farm/settings", json={"spool_archive": True, "spool_archive_g": 12}).json()
    assert s["spool_archive"] is True and s["spool_archive_g"] == 12
    assert c.put("/api/farm/settings", json={"spool_archive_g": 500}).status_code == 400
    assert c.put("/api/farm/settings", json={"spool_archive": False}).json()["spool_archive_g"] == 12


def _low_alert(slots=None):
    """A low roll in a printer, and the id of its alert."""
    from app.db import session_scope
    from app.kv import set_setting
    from app.services import filament_stock as fs
    with session_scope() as db:
        set_setting(db, "filament_told", {})
        fs.check(db, slots or [{"spool_id": 21, "printer": "H2D", "slot": "AMS A slot 2"}])
        return _alerts(db, "filament_low")[0].id


def test_a_low_roll_goes_on_the_shopping_list(clean):
    from app.db import session_scope
    from app.services import filament_stock as fs
    from app.models import FilamentCatalog
    with session_scope() as db:
        db.query(FilamentCatalog).filter(FilamentCatalog.filament_id.in_((910, 911))).delete()
        db.add_all([_spool(21, 60, fid=910, name="PLA Matte", hx="#223344"), FilamentCatalog(filament_id=910, vendor="Acme", name="PLA Matte", material="PLA", color_hex="#223344"),
                    FilamentCatalog(filament_id=911, vendor="Else", name="PLA Basic", material="PLA", color_hex="#223344")])
    try:
        c, aid = _client(), _low_alert()
        a = c.get(f"/api/alerts/{aid}").json()
        assert a["fixable"] == "guided" and ["Left", "60 g"] in a["context"]["summary"] and ["Filament", "Acme PLA PLA Matte (S21)"] in a["context"]["summary"]
        assert [(p["id"], p["button"], p["allowed"], p["off"]) for p in a["context"]["paths"]] == [
            ("want", "Add to shopping list", True, None), ("archive", "Archive the roll", True, None), ("quiet", "Dismiss for good", True, None), ("load", "Open Filament", True, None)]
        r = c.post(f"/api/alerts/{aid}/do/want", json={})
        assert r.status_code == 200 and r.json()["closed"] and r.json()["alert"]["fix"] == "on the shopping list", r.text
        row, = [f for f in c.get("/api/planner").json()["filament"] if any("H2D AMS A slot 2" in (w["for"] or "") for w in f["wanted"])]
        assert row["label"] == "Matte PLA" and row["buy_spools"] >= 1 and row["catalog"]["filament_id"] == 910      # the very same filament, not the nearest
        with session_scope() as db:
            fs.check(db, [{"spool_id": 21, "printer": "H2D", "slot": "AMS A slot 2"}])
            assert _alerts(db, "filament_low") == []                # taken care of: it isn't told again
        again = c.get(f"/api/alerts/{_low_alert()}").json()["context"]["paths"][0]
        assert again["id"] == "want" and "already" in again["off"]
    finally:
        with session_scope() as db:
            db.query(FilamentCatalog).filter(FilamentCatalog.filament_id.in_((910, 911))).delete()


def test_dismissed_for_good_is_never_told_again_until_someone_undoes_it(clean):
    from app.db import session_scope
    from app.services import filament_stock as fs
    slots = [{"spool_id": 21, "printer": "H2D", "slot": "AMS A slot 2"}, {"spool_id": 22, "printer": "H2D", "slot": "AMS A slot 3"}]
    with session_scope() as db:
        db.add_all([_spool(21, 60), _spool(22, 800, name="Red", hx="#FF0000")])
    c, aid = _client(), _low_alert(slots)
    assert c.post(f"/api/mobile/v1/alerts/{aid}/do/quiet", json={}).json()["closed"]
    with session_scope() as db:
        for g in (900, 40, 900, 20):                                 # filled and low again, twice
            db.query(type(_spool(1, 1))).filter_by(spool_id=21).one().remaining_g = g
            db.flush()
            fs.check(db, slots)
        assert _alerts(db, "filament_low") == []
        db.query(type(_spool(1, 1))).filter_by(spool_id=22).one().remaining_g = 30
        db.flush()
        fs.check(db, slots)
        assert [a.subject["spool"] for a in _alerts(db, "filament_low")] == [22]                 # only that roll
    s = c.get("/api/farm/settings").json()["filament_low_quiet"]
    assert [(x["spool"], x["what"]) for x in s] == [(21, "Acme PLA Black")]
    assert c.put("/api/farm/settings", json={"filament_low_again": 21}).json()["filament_low_quiet"] == []
    with session_scope() as db:
        fs.check(db, slots)
        assert sorted(a.subject["spool"] for a in _alerts(db, "filament_low")) == [21, 22]
        # A roll that is gone leaves nothing to the next one with its number, and an empty list of spools says nothing.
        fs.set_quiet(db, 21, True, "Ann")
        rows = db.query(type(_spool(1, 1)))
        rows.delete()
        db.flush()
        fs.check(db, slots)
        assert list(fs.quiet(db)) == [21]
        db.add(_spool(22, 30))
        db.flush()
        fs.check(db, slots)
        assert fs.quiet(db) == {}


def test_a_low_roll_goes_to_the_archive(farm, key, clean):  # noqa: F811
    from app.db import session_scope
    from app.services import spool_library as lib
    c, (_, fake) = _client(), farm
    fake.spools[21]["weight_used"] = 950
    with session_scope() as db:
        lib.refresh_cache(db)
    aid = _low_alert()
    p = next(x for x in c.get(f"/api/alerts/{aid}").json()["context"]["paths"] if x["id"] == "archive")
    assert "50 g" in p["confirm"] and "put it back" in p["detail"]
    r = c.post(f"/api/alerts/{aid}/do/archive", json={})
    assert r.status_code == 200 and r.json()["closed"], r.text
    assert fake.spools[21]["archived_at"]
    with session_scope() as db:
        assert db.query(type(_spool(1, 1))).filter_by(spool_id=21).count() == 0
    with session_scope() as db:                                      # an alert that is still open after the roll has gone
        from app.services import alerts
        alerts.notify(db, "filament_low", "old", "old", subject={"printer": "H2D", "spool": 21})
        old = _alerts(db, "filament_low")[0].id
    ctx = c.get(f"/api/alerts/{old}").json()["context"]
    assert ctx["paths"] == [] and "no longer in stock" in ctx["note"] and c.post(f"/api/alerts/{old}/do/archive", json={}).status_code == 400


def test_each_way_takes_its_own_right():
    from types import SimpleNamespace
    from app.services import alert_fixes as f
    low = SimpleNamespace(kind="filament_low")
    ways = lambda: {"paths": [{"id": i, "open": None, "off": None} for i in ("want", "archive", "quiet")] + [{"id": "load", "open": {"web": "/x"}, "off": None}]}  # noqa: E731
    may = lambda *p: [x["id"] for x in f.for_person(low, ways(), p)["paths"] if x["allowed"]]  # noqa: E731
    assert may("view") == ["load"] and may("view", "orders") == ["want", "quiet", "load"]
    assert may("view", "inventory") == ["want", "archive", "quiet", "load"] and may("view", "farm_control") == ["want", "quiet", "load"]
    assert f.for_person(low, ways(), ("view",))["paths"][1]["off"] == "Your role may not change the stock."
    assert not f.allowed("alarm", "clear", ("view", "inventory")) and f.allowed("alarm", "clear", ("view", "farm_control"))
