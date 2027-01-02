"""The weekly license check tells each change once and says what it could not read; and an import on a hub without
InvenTree or an AI says what it does instead."""
import pytest

from app.clients.base import ApiError
from app.db import SessionLocal
from app.models import Job, Model


@pytest.fixture
def db(env):
    s = SessionLocal()
    yield s
    s.rollback()
    s.close()


@pytest.fixture
def watch(db, monkeypatch):
    """Run the check over made models; answers (the job's result, the mails it sent)."""
    from app import sources, tasks
    site, mails = {}, []

    def look(_db, platform, ext_id):
        got = site[(platform, ext_id)]
        if isinstance(got, Exception):
            raise got
        return got
    monkeypatch.setattr(sources, "current_license", look)
    monkeypatch.setattr(tasks, "send_mail", lambda subject, text, **k: mails.append((subject, text)))
    for m in db.query(Model).filter(Model.source_platform.in_(sources.RECHECKED)):
        m.source_platform = None

    def add(code, platform, ext_id, license_code, shows):
        m = Model(code=code, name=f"Model {code}", slug=code.lower(), source=platform, source_platform=platform,
                  source_ext_id=ext_id, license_code=license_code)
        db.add(m)
        db.flush()
        site[(platform, ext_id)] = shows
        return m

    def run():
        mails.clear()
        return tasks._lic_recheck(db, Job(kind="license.recheck", payload={}, created_by="test")), list(mails)
    return site, add, run


def test_a_change_is_told_once(db, watch):
    site, add, run = watch
    add("LW-1", "thingiverse", "1", "BY", "Creative Commons - Attribution")
    changed = add("LW-2", "thingiverse", "2", "BY", "Creative Commons - Attribution - Non-Commercial")
    gone = add("LW-3", "creality", "3", "BY", None)
    silent = add("LW-4", "creality", "4", "BY", "")               # the page names no license: nothing to compare
    out, mails = run()
    assert out == {"checked": 4, "changed": 2, "unread": 0} and len(mails) == 1
    subject, text = mails[0]
    assert "2 model license changes" in subject and "LW-2 Model LW-2: BY -> BY-NC" in text
    assert "LW-3 Model LW-3: removed from Creality Cloud" in text and "LW-4" not in text and "LW-1" not in text
    assert (changed.license_code, gone.license_code, silent.license_code) == ("BY", "BY", "BY"), "the record is kept"
    out, mails = run()
    assert out["changed"] == 0 and mails == [], "the same news is not sent every week"
    site[("thingiverse", "2")] = "Creative Commons - Attribution"                    # back to what it was
    assert run()[1] == []
    site[("thingiverse", "2")] = "Creative Commons - Attribution - Non-Commercial"   # and changed again: news
    assert run()[0]["changed"] == 1


def test_a_site_that_cannot_be_read_is_said_once(db, watch):
    from app import sources
    site, add, run = watch
    for n in range(3):
        add(f"LW-1{n}", "thingiverse", f"1{n}", "BY", ApiError("thingiverse", 401, "the App Token is not valid"))
    add("LW-20", "creality", "20", "BY", "CC BY")
    out, mails = run()
    assert out["unread"] == 3 and out["checked"] == 1
    assert len(mails) == 1 and "Thingiverse could not be read, so 3 models from it were not checked: the App Token is not valid." in " ".join(mails[0][1].split())
    unread = sources.status(db)
    assert unread["thingiverse"]["license_unread"]["models"] == 3 and unread["creality"]["license_unread"] is None
    assert run()[1] == []
    for n in range(3):
        site[("thingiverse", f"1{n}")] = "Creative Commons - Attribution"
    assert run()[1] == [] and sources.status(db)["thingiverse"]["license_unread"] is None
    site[("thingiverse", "10")] = RuntimeError("x")
    assert len(run()[1]) == 1


def test_the_license_tab_promises_the_check_only_where_there_is_one(db):
    from app.serialize import model_detail
    for platform, yes in ("thingiverse", True), ("cults3d", False), ("web", False), ("printables", False):
        m = Model(code=f"LT-{platform}", name="x", slug=f"lt-{platform}", source=platform, source_platform=platform, license_code="BY")
        db.add(m)
        db.flush()
        assert model_detail(m)["license"]["rechecked"] is yes


def test_hardware_goes_into_the_notes_without_inventree(db):
    from app.sources.base import import_normalized, preview_dict
    n = {"platform": "web", "id": "hw1", "url": "https://example.com/m", "title": "Lamp", "description_html": "<p>A lamp.</p>",
         "designer": {"name": "Robin"}, "license_raw": "CC BY", "photos": [], "profiles": [], "files": [], "raw": {}, "by_hand": True,
         "supplies": [{"title": "M3x8 screws", "qty": 4, "qty_known": True}, {"title": "LED strip", "qty": 1, "qty_known": False}]}
    assert preview_dict(db, n, True, False)["supplies_in_notes"] is True
    m, report = import_normalized(db, dict(n))
    assert "4 x M3x8 screws, LED strip" in m.notes and not m.product.parts
    assert report["hardware_in_notes"] == 2 and not [w for w in report["warnings"] if "supply" in w or "InvenTree" in w]
    m, _ = import_normalized(db, dict(n))
    assert m.notes.count("M3x8 screws") == 1


def test_the_plan_says_whether_an_ai_can_translate(db):
    from app.services import import_language as il
    assert il.can_translate(db) is False


def _photo(seed: int, fmt: str) -> bytes:
    import io
    import random
    from PIL import Image, ImageDraw
    r, im = random.Random(seed), Image.new("RGB", (640, 480), (240, 240, 240))
    d = ImageDraw.Draw(im)
    for _ in range(12):
        x, y = r.randrange(600), r.randrange(440)
        d.ellipse((x, y, x + r.randrange(30, 200), y + r.randrange(30, 200)), fill=tuple(r.randrange(256) for _ in "rgb"))
    out = io.BytesIO()
    im.save(out, fmt, quality=80)
    return out.getvalue()


def test_the_same_photo_in_another_format_is_not_added_again(db):
    """Thingiverse answers a PNG the first time and a WebP later: importing again doubled the photos."""
    from app.sources.base import import_normalized
    n = {"platform": "thingiverse", "id": "990011", "url": "https://www.thingiverse.com/thing:990011", "title": "Photos twice",
         "photos": ["https://x.example/1", "https://x.example/2", "https://x.example/3"], "license_raw": "Creative Commons - Attribution"}
    first = {u: _photo(i, "PNG") for i, u in enumerate(n["photos"])}
    first["https://x.example/3"] = _photo(0, "JPEG")            # the cover is listed twice
    m, _ = import_normalized(db, n, fetch_bytes=first.get)
    assert len(m.images) == 2
    again = {u: _photo(i, "WEBP") for i, u in enumerate(n["photos"])}      # the third is a new one by now
    m2, _ = import_normalized(db, n, fetch_bytes=again.get)
    assert m2.id == m.id and len(m2.images) == 3
