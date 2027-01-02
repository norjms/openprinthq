"""Printer errors in plain words (services/error_texts.py), from the hub's own tables, for every kind of printer."""
import re

import pytest
from sqlalchemy import func, select

from app.db import SessionLocal, engine
from app.models import PrinterErrorSeed, PrinterErrorText, PrinterErrorUnknown
from app.services import error_texts as et


@pytest.fixture
def db():
    et.forget()
    et._noted.clear()
    s = SessionLocal()
    yield s
    s.rollback()
    s.close()


def test_every_list_is_loaded_into_the_table(db):
    have = dict(db.execute(select(PrinterErrorText.source, func.count()).group_by(PrinterErrorText.source)).all())
    assert set(have) == {p.stem for p in et.DATA.glob("*.tsv")}
    assert have["bambu"] > 7000 and have["prusa"] > 250 and have["snapmaker_u1"] > 150
    assert {s for v in et.LISTS.values() for s in v} <= set(have)


def test_loading_again_changes_nothing_and_keeps_the_teams_own_words(db, tmp_path):
    with engine().begin() as c:
        assert et.seed(c) == {}
    (tmp_path / "duet_test.tsv").write_text("match\tcode\tseverity\ttitle\tdetail\taction\ncode\tA1\tserious\tFirst\t\t\ncode\tA2\tserious\tSecond\t\t\n")
    with engine().begin() as c:
        assert et.seed(c, tmp_path) == {"duet_test": 2}
    try:
        row = db.scalar(select(PrinterErrorText).where(PrinterErrorText.source == "duet_test", PrinterErrorText.code == "A1"))
        row.title, row.origin = "Our own words", "team"
        db.commit()
        (tmp_path / "duet_test.tsv").write_text("match\tcode\tseverity\ttitle\tdetail\taction\ncode\tA1\tserious\tChanged\t\t\ncode\tA3\tserious\tThird\t\t\n")
        with engine().begin() as c:
            assert et.seed(c, tmp_path) == {"duet_test": 1}
        db.expire_all()
        got = dict(db.execute(select(PrinterErrorText.code, PrinterErrorText.title).where(PrinterErrorText.source == "duet_test")).all())
        assert got == {"A1": "Our own words", "A3": "Third"}
    finally:
        db.execute(PrinterErrorText.__table__.delete().where(PrinterErrorText.source == "duet_test"))
        db.execute(PrinterErrorSeed.__table__.delete().where(PrinterErrorSeed.source == "duet_test"))
        db.commit()
        et.forget()


def test_codes_in_every_spelling_are_one_code():
    assert et.norm("HMS_0500_0600_0002_0005") == et.norm("0500-0600-0002-0005") == "0500060000020005"
    assert et.norm("PRINT_ERR_0500_8051") == et.norm("0500_8051") == "05008051"
    assert et.norm("key835") == "KEY835" and et.norm("print_error") == "PRINT_ERROR"
    assert et.shown("0702200000020025") == "0702-2000-0002-0025"


# What each kind of printer really sends, and words that must be in what people read.
SAYS = [
    # Bambu: HMS and print-error codes, with the wording of its own model where it differs
    ("bambu", "0702200000020025", None, None, "AMS C slot 1 feed resistance is too high"),
    ("bambu", "HMS_0702-2000-0002-0025", None, "31B", "AMS C slot 1"),
    ("bambu", "0500_809C", None, "31B", "plate"),
    ("bambu", "0500_8051", None, None, "build plate"),
    # Klipper: its shutdown and print messages, with the names in them made readable
    ("klipper", "klippy_shutdown", "MCU 'mcu' shutdown: Timer too close\nOnce the underlying issue is corrected, use the\n\"FIRMWARE_RESTART\" command", None, "mainboard"),
    ("klipper", "print_error", "Heater heater_bed not heating at expected rate\nSee the 'verify_heater' section", None, "bed"),
    ("klipper", "print_error", "Move out of range: 351.000 10.000 5.000 [0.000]", None, "outside"),
    ("klipper", "klippy_shutdown", "Klipper reports shutdown: the firmware is not running", None, "shut down"),
    # Creality and Snapmaker U1 wrap a code and a message in JSON
    ("klipper", "print_error", '{"code":"key111", "msg":"Heater extruder not heating at expected rate", "values":[]}', None, "nozzle"),
    ("klipper", "print_error", '{"coded": "0003-0523-0000-0000", "oneshot": 0, "msg":"e0 filament runout"}', None, "filament"),
    # PrusaLink, OctoPrint and Marlin boards
    ("prusalink", "attention", "The printer needs attention (filament runout, MMU or a detected crash); resume it at the printer", None, "needs"),
    ("prusalink", "17201", None, None, "bed doesn't heat"),
    ("prusalink", "04402", None, None, "MMU"),
    ("octoprint", "printer_error", "Error: Thermal Runaway, system stopped! Heater_ID: 0", None, "heat"),
    ("mks", "printer_error", "The printer reports an error", None, "error"),
    # numbers
    ("flashforge", "E0001", None, None, ""),
    ("elegoo_cc2", "print_error", "Filament tangled on spool", None, "Filament tangled"),
    ("duet", "printer_error", "Error: Heating fault on heater 1, temperature rising much more slowly than the expected 2.0°C/sec", None, "heat"),
]


@pytest.mark.parametrize("source,code,text,model,want", SAYS)
def test_each_kind_of_printer_reads_as_words(db, source, code, text, model, want):
    e = et.explain(source, code, text, model, db=db)
    assert e["known"], e
    assert want.lower() in e["message"].lower(), e
    assert et.readable(e["title"]), e
    assert not re.search(r"\{|\}|\bkey\d|[0-9A-F]{4}[-_][0-9A-F]{4}|!!", e["message"]), e


def test_every_row_reads_as_words(db):
    """No list has a title that is itself a code, or a placeholder nothing fills."""
    for src, code, title, detail, action, match in db.execute(select(
            PrinterErrorText.source, PrinterErrorText.code, PrinterErrorText.title, PrinterErrorText.detail,
            PrinterErrorText.action, PrinterErrorText.match).where(PrinterErrorText.internal.is_(False))):
        assert re.search(r"[A-Za-z]{3}", title), (src, code, title)
        stars = code.count("*") if match == "text" else 0
        for n in re.findall(r"\{(\w+)\}", f"{title} {detail} {action}"):
            assert (n == "n" and "*" in code) or (n.isdigit() and int(n) <= stars), (src, code, title)


def test_a_model_has_its_own_wording(db):
    a = et.explain("bambu", "0300100000020002", None, "00M", db=db)
    b = et.explain("bambu", "0300100000020002", None, "239", db=db)
    assert a["title"] == b["title"] and a["action"] != b["action"]


def test_an_unknown_code_is_never_the_headline_alone_and_is_written_down(db):
    e = et.explain("bambu", "0C00010000020099", "HMS 0C00_0099", "31B", db=db)
    assert e["title"] == "Unknown error (code 0C00-0100-0002-0099)" and not e["known"]
    assert e["code"] == "0C00-0100-0002-0099"
    et._noted.clear()
    et.explain("bambu", "0C00010000020099", "HMS 0C00_0099", "31B", db=db)
    db.rollback()
    row = db.scalar(select(PrinterErrorUnknown).where(PrinterErrorUnknown.code == "0C00010000020099"))
    assert row.source == "bambu" and row.seen == 2 and row.model == "31B"


def test_the_printers_own_words_come_before_unknown(db):
    e = et.explain("elegoo", "9999", "The door sensor cable came loose. Please check it.", db=db)
    assert e["title"] == "The door sensor cable came loose" and e["action"] == "Please check it."
    assert e["code"] == "9999"


def test_a_code_bambu_lists_without_text_is_internal(db):
    e = et.explain("bambu", "0500060000020006", None, "31B", db=db)
    assert e["internal"] and not e["known"] and e["title"].startswith("Unknown error (code")
    assert db.scalar(select(PrinterErrorUnknown).where(PrinterErrorUnknown.code == "0500060000020006")) is None


def test_nothing_at_all_still_says_something(db):
    assert et.explain(None, None, None, db=db)["title"] == "The printer reports an error"
    assert et.explain("obico", "printer_error", "", db=db)["title"]


def test_bambus_newer_words_replace_the_shipped_ones(db, monkeypatch):
    class R:
        def __init__(self, items):
            self.items = items

        def json(self):
            return {"data": {"device_error": {"en": []}, "device_hms": {"en": self.items}}}

    asked = []

    def get(url, params, timeout):
        asked.append(params)
        if params.get("d"):
            return R([{"ecode": "0702200000020025", "intro": "Only on this model; please check slot 1."}])
        return R([{"ecode": "0C00010000020014", "intro": "The nozzle camera does not answer."}, {"ecode": "0500060000020006", "intro": ""},
                  {"ecode": "FFFF010000020001", "intro": "A brand new fault. Please restart the printer."}])

    monkeypatch.setattr(et.httpx, "get", get)
    assert et.refresh_bambu(db, ["31B"])["changed"] == 3
    assert asked == [{"lang": "en"}, {"lang": "en", "d": "31B"}]
    et.forget()
    assert et.explain("bambu", "0C00010000020014", None, "31B", db=db)["title"] == "The nozzle camera does not answer"
    assert et.explain("bambu", "FFFF010000020001", None, None, db=db)["action"] == "Please restart the printer."
    assert et.explain("bambu", "0702200000020025", None, "31B", db=db)["title"] == "Only on this model"
    db.rollback()
    et.forget()


def test_a_refused_command_says_what_it_means_for_a_hub(db):
    for model in (None, "P3C", "H2D"):
        for code in ("0500050000010007", "0500-0500-0001-0007", "0500_0500_0001_0007"):
            e = et.explain("bambu", code, "MQTT Command verification failed, please update Studio or Handy.", model, db=db)
            assert e["title"] == "The printer refused a command" and "sign commands" in e["action"] and e["code"] == "0500-0500-0001-0007"
    row = db.scalar(select(PrinterErrorText).where(PrinterErrorText.source == "bambu", PrinterErrorText.code == "0500050000010007"))
    row.title, row.origin = "Our own words", "team"
    db.flush()
    et.forget()
    assert et.explain("bambu", "0500050000010007", None, None, db=db)["title"] == "Our own words"
    db.rollback()
    et.forget()


def test_an_alarm_row_reads_as_words_and_keeps_its_code(db):
    a = et.alarm({"id": 3, "printer_id": 1, "printer_name": "Voron", "source": "klipper", "code": "print_error", "full_code": None,
                  "message": "!! Extrude below minimum temp\nSee the 'min_extrude_temp' config option for details", "fault_model": "Voron 2.4"}, db)
    assert a["code"] == "print_error" and a["error_code"] is None and "fault_model" not in a
    assert "too cold" in a["message"].lower() and a["raw_message"].startswith("!!")
    assert et.alarms([{"source": "bambu", "code": "0500_0006", "full_code": "0500060000020006", "message": "HMS 0500_0006"}], db) == []


def test_the_farms_own_alerts_read_as_sentences_without_a_made_up_code(db):
    silent = et.alarm({"id": 1, "source": "bambu", "code": "unexplained", "severity": "serious", "message":
        "The printer ended the print and did not say why. The only code it shows is HMS_0500-0600-0002-0006, which Bambu Lab publishes no "
        "text for. Other codes of this group are about the printer's cameras. Look at the printer's screen. "
        "If the next print does not start either, turn the printer off and on."}, db)
    assert silent["title"] == "The printer ended the print and did not say why"
    assert silent["error_code"] == "0500-0600-0002-0006" and not silent["internal"]     # shown, with the code to look up
    assert "HMS_0500-0600-0002-0006" in silent["message"] and "turn the printer off and on" in silent["message"]
    late = et.alarm({"id": 2, "source": "bambu", "code": "print_not_started", "severity": "serious", "message":
        "The printer did not start the print it was sent. The job is back in the queue and will be sent again. "
        "Look at the printer's screen for a question or an error. If it happens again, turn the printer off and on."}, db)
    assert [a["id"] for a in et.alarms([{"id": 1, "source": "bambu", "code": "unexplained", "message": silent["raw_message"]}], db)] == [1]
    assert late["title"] == "The printer did not start the print it was sent" and late["error_code"] is None
