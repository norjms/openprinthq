"""Lasers and UV printers (docs/machines.md), against stand-ins of our own: an xTool of either firmware on this machine,
and the eufyMake sign-in and messages. No real machine and no maker's server is asked."""
import asyncio
import http.server
import json
import ssl
import threading
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from app.clients import eufymake, xtool

KEY = bytes(range(32))


@pytest.fixture()
def client():
    from app.main import app
    from app.db import SessionLocal
    from app.models import CraftMachine
    with TestClient(app) as c:
        yield c
    s = SessionLocal()
    s.query(CraftMachine).delete()
    s.commit()
    s.close()


@pytest.fixture()
def nowhere(monkeypatch):
    """Ports nothing listens on."""
    monkeypatch.setattr(xtool, "REST_PORT", 9)
    monkeypatch.setattr(xtool, "WS_PORT", 9)


@pytest.fixture()
def old_laser(nowhere, monkeypatch):
    """Firmware that answers over HTTP. Yields what it answers and the paths it was asked."""
    say = {"/device/machineInfo": {"code": 0, "data": {"deviceName": "xTool P2S", "sn": "MXPK001", "laserPower": [55],
                                                      "firmware": {"package_version": "40.22.009.01"}}},
           "/device/runningStatus": {"code": 0, "data": {"curMode": {"mode": "P_WORKING", "subMode": ""}}},
           "/processing/progress": {"code": 0, "data": {"workingTime": 754}}}
    asked = []

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            d = say.get(self.path)
            self.send_response(200 if d else 404)
            self.end_headers()
            self.wfile.write(json.dumps(d or {}).encode())

        def log_message(self, *_):
            pass
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    monkeypatch.setattr(xtool, "REST_PORT", s.server_address[1])
    yield say, asked
    s.shutdown()


@pytest.fixture()
def new_laser(nowhere, monkeypatch, tmp_path):
    """Firmware that answers over the WebSocket. button: None, or how many questions until it counts as pressed."""
    from datetime import datetime, timedelta, timezone

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID
    from websockets.asyncio.server import serve
    k = ec.generate_private_key(ec.SECP256R1())
    n = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "laser")])
    now = datetime.now(timezone.utc)
    crt = (x509.CertificateBuilder().subject_name(n).issuer_name(n).public_key(k.public_key()).serial_number(1)
           .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1)).sign(k, hashes.SHA256()))
    pem = tmp_path / "laser.pem"
    pem.write_bytes(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
                    + crt.public_bytes(serialization.Encoding.PEM))
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(pem)
    box = {"button": None, "asked": [], "mode": "P_IDLE", "lid": "off"}

    async def handle(ws):
        buf = b""
        async for got in ws:
            frames, buf = xtool.unframe(buf + got)
            for _, body in frames:
                q = json.loads(body)
                box["asked"].append((q["method"], q["url"]))
                code, data = 0, {}
                if q["url"] == "/v1/user/parity":
                    if box["button"] is not None and q["data"]["token"] != "tok-1":
                        code, data = 406, {"authState": "DENIED"}
                    else:
                        data = {"sessionToken": "s1"} if box["button"] is not None else {}
                elif q["url"] == "/v1/user/auth-status":
                    box["button"] -= 1
                    code, data = (0, {"token": "tok-1", "sessionToken": "s1"}) if box["button"] <= 0 else (406, {})
                elif box["button"] is not None and q.get("sessionToken") != "s1":
                    code = 401
                elif q["url"] == "/v1/device/machineInfo":
                    data = {"deviceName": "xTool F1 Ultra", "sn": "MXF1", "laserPower": [20, 20], "firmware": {"package_version": "40.52.018.00"}}
                elif q["url"] == "/v1/device/runtime-infos":
                    data = {"curMode": {"mode": box["mode"], "subMode": ""}}
                elif q["url"] == "/v1/processing/progress":
                    data = {"workingTime": 61}
                elif q["url"] == "/v1/peripheral/param" and q["params"] == {"type": "gap"}:
                    data = {"state": box["lid"]}
                else:
                    code = -2
                await ws.send(xtool.frame(json.dumps({"url": "/work/mode", "data": {}, "timestamp": 1}).encode()))     # to everybody
                f = xtool.frame(json.dumps({"type": "response", "code": code, "transactionId": q["transactionId"], "data": data}).encode())
                await ws.send(f[:7])                                     # in two halves, as a machine may
                await ws.send(f[7:])
    ready, over, loop = threading.Event(), asyncio.Event(), asyncio.new_event_loop()

    async def run():
        async with serve(handle, "127.0.0.1", 0, ssl=tls) as s:
            box["port"] = s.sockets[0].getsockname()[1]
            ready.set()
            await over.wait()
    t = threading.Thread(target=lambda: loop.run_until_complete(run()), daemon=True)
    t.start()
    assert ready.wait(10)
    monkeypatch.setattr(xtool, "WS_PORT", box.pop("port"))
    yield box
    loop.call_soon_threadsafe(over.set)
    t.join(10)


@pytest.fixture()
def lan(monkeypatch):
    """127.0.0.1 is refused as an address, so the stand-in is reached by a private one."""
    monkeypatch.setattr(xtool, "_url_host", lambda h: "127.0.0.1")


def _add(c, **kw):
    return c.post("/api/machines/v1", json={"model": "p2s", "name": "", "host": "192.168.77.5", **kw})


def _again():
    """Let the next look ask the machine."""
    from app.db import SessionLocal
    from app.models import CraftMachine
    s = SessionLocal()
    s.query(CraftMachine).update({"checked_at": None})
    s.commit()
    s.close()


def test_a_p2s_with_older_firmware(client, old_laser, lan):
    say, asked = old_laser
    r = _add(client)
    assert r.status_code == 200, r.text
    m = client.get("/api/machines/v1").json()["machines"][0]
    assert (m["name"], m["label"], m["host"]) == ("xTool P2S", "xTool P2S", "192.168.77.5")
    assert {k: m["status"][k] for k in ("state", "elapsed_s", "serial", "laser_w", "firmware")} == {
        "state": "working", "elapsed_s": 754, "serial": "MXPK001", "laser_w": ["55"], "firmware": "40.22.009.01"}
    n = len(asked)
    client.get("/api/machines/v1")
    assert len(asked) == n, "an answer of some seconds ago is new enough"
    say["/device/runningStatus"]["data"]["curMode"]["mode"] = "P_FINISH"
    _again()
    s = client.get("/api/machines/v1").json()["machines"][0]["status"]
    assert s["state"] == "done" and "elapsed_s" not in s
    assert _add(client).json()["detail"] == "That machine is here already."


def test_a_laser_that_is_off_keeps_what_it_is(client, old_laser, lan, monkeypatch):
    _add(client)
    monkeypatch.setattr(xtool, "REST_PORT", 9)
    _again()
    m = client.get("/api/machines/v1").json()["machines"][0]
    assert m["status"]["state"] == "offline" and m["status"]["firmware"] == "40.22.009.01" and m["seen_at"]


def test_an_f1_ultra_with_newer_firmware_is_only_ever_asked(client, new_laser, lan):
    new_laser["mode"] = "P_WORKING"
    r = _add(client, model="f1ultra", name="Galvo")
    assert r.status_code == 200, r.text
    s = r.json()["added"][0]["status"]
    assert (s["state"], s["elapsed_s"], s["lid"], s["laser_w"]) == ("working", 61, "open", ["20", "20"])
    assert "protocol" not in s and "token" not in s
    assert {m for m, _ in new_laser["asked"]} == {"GET"}


def test_a_machine_that_wants_its_button_pressed(client, new_laser, lan):
    new_laser["button"] = 2
    m = _add(client, model="f1ultra").json()["added"][0]
    assert m["status"]["state"] == "pairing"
    r = client.post(f"/api/machines/v1/{m['id']}/pair")
    assert r.status_code == 200 and r.json()["status"]["state"] == "idle", r.text
    new_laser["asked"].clear()
    _again()
    assert client.get("/api/machines/v1").json()["machines"][0]["status"]["state"] == "idle"
    assert ("GET", "/v1/user/auth-status") not in new_laser["asked"], "the token is kept"
    assert "tok-1" not in client.get("/api/machines/v1").text


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "8.8.8.8", "169.254.169.254", "::1", "http://192.168.1.4", "192.168.1.4:80", "", "a b", "1.2.3"])
def test_only_an_address_on_the_network(client, nowhere, host):
    r = _add(client, host=host)
    assert r.status_code == 422 and "address" in r.json()["detail"]


def test_nothing_at_the_address(client, nowhere, lan):
    r = _add(client)
    assert r.status_code == 422 and "Nothing at 192.168.77.5 answers as an xTool" in r.json()["detail"]
    assert client.get("/api/machines/v1").json()["machines"] == []


def test_a_name_and_removing(client, old_laser, lan):
    mid = _add(client).json()["added"][0]["id"]
    assert client.patch(f"/api/machines/v1/{mid}", json={"name": "Big laser"}).json()["name"] == "Big laser"
    assert client.delete(f"/api/machines/v1/{mid}").json() == {"ok": True}
    assert client.delete(f"/api/machines/v1/{mid}").status_code == 404


def test_frames():
    a, b = xtool.frame(b'{"a":1}'), xtool.frame(b"{}")
    got, rest = xtool.unframe(b"junk" + a + b + a[:9])
    assert got == [(4, b'{"a":1}'), (4, b"{}")] and rest == a[:9]
    assert xtool.unframe(a[:-1] + b"x" + b)[0] == [(4, b"{}")]
    assert xtool.crc16(b"123456789") == 0xBB3D


# ------------------------------------------------------------------------------------------------ eufyMake

REPORTS = [{"commandType": 1000, "status": {"state": 2, "step": 4}}, {"commandType": 1001, "progress": 4250, "time": 600, "totalTime": 300},
           {"commandType": 1100, "ink": {"leftInk": [9000, 100, 5000, 0, 10000, 7777], "status": [1, 1, 1, 0, 1, 1]}, "wasteInk": {"leftInk": 6000}}]


def _printer_says(reports, key=KEY):
    body = eufymake._aes(key, eufymake.IV, json.dumps(reports).encode())
    f = b"MA" + (24 + len(body) + 1).to_bytes(2, "little") + bytes([5, 1, 6, 5, 0x46, 0xC0, 1, 0]) + bytes(12) + body
    return f + bytes([eufymake._xor(f)])


def test_the_question_is_the_one_the_notes_give():
    q = eufymake.question(KEY, {"commandType": 1027, "value": 0}, "123e4567-e89b-12d3-a456-426614174000")
    assert q[64:-1].hex() == "4eefff5462a6254d523742cbbfea3a462eb8b99795fc98b2f674b31ad2a1c9a3" and len(q) == 97
    assert eufymake.answer(KEY, q) == [{"commandType": 1027, "value": 0}]


def test_messages_that_are_broken_or_for_somebody_else_say_nothing():
    f = _printer_says(REPORTS)
    assert eufymake.answer(KEY, f) == REPORTS
    assert eufymake.answer(bytes(32), f) == [] and eufymake.answer(KEY, f[:-2]) == [] and eufymake.answer(KEY, b"") == []


def test_what_the_reports_mean():
    d = eufymake.facts(REPORTS)
    assert (d["state"], d["text"], d["progress"], d["left_s"], d["elapsed_s"], d["waste_full"]) == ("working", "Printing", 42.5, 600, 300, 40.0)
    assert [(s["label"], s["percent"], s["missing"]) for s in d["supplies"]][:4] == [
        ("Cyan", 90.0, False), ("Magenta", 1.0, False), ("Yellow", 50.0, False), ("Black", None, True)]
    assert eufymake.facts([{"commandType": 1000, "state": 2, "step": 7}])["text"] == "Busy with a print"
    assert eufymake.facts([{"commandType": 1000, "state": 77, "step": 1}])["state"] == "unknown"


def _maker(answers):
    """eufyMake's sign-in server, which can open the sealed password only if it was sealed as its programs do it."""
    seen = []

    def handler(req):
        seen.append((req.url.path, dict(req.headers), json.loads(req.content)))
        return httpx.Response(200, json=answers[req.url.path](seen))
    return httpx.MockTransport(handler), seen


def test_signing_in_seals_the_password_and_finds_the_printer(client, monkeypatch):
    first = {"code": 0, "data": {"auth_token": "step-1", "fa_info": {"step": 26052}}}
    good = {"code": 0, "data": {"auth_token": "t", "user_id": "u9", "email": "me@example.com", "fa_info": {"step": 0}}}
    both = [{"station_sn": "E1SN", "station_name": "UV", "station_model": "V8260", "secret_key": KEY.hex()},
            {"station_sn": "M5", "station_model": "V8111", "secret_key": KEY.hex()}]
    t, seen = _maker({"/v2/passport/login": lambda s: good if s[-1][2].get("verify_code") == "123456" else first,
                      "/v1/app/query_fdm_list": lambda s: {"code": 0, "data": both}})
    real = eufymake.sign_in
    monkeypatch.setattr(eufymake, "sign_in", lambda *a: real(*a, transport=t))
    body = {"model": "e1", "email": "Me@example.com", "password": "hunter2 secret", "region": "eu"}
    r = client.post("/api/machines/v1", json=body).json()
    assert r["needs_code"] and "step-1" not in r["step"]
    monkeypatch.setattr(eufymake, "read", lambda who, region: eufymake.facts(REPORTS) if (who["serial"], region) == ("E1SN", "eu") else None)
    r = client.post("/api/machines/v1", json={**body, "code": "123456", "step": r["step"]})
    assert r.status_code == 200 and [m["name"] for m in r.json()["added"]] == ["UV"], r.text
    assert "hunter2" not in json.dumps([x[2] for x in seen]) and seen[1][1]["x-auth-token"] == "step-1"
    page = client.get("/api/machines/v1")
    assert page.json()["machines"][0]["status"]["progress"] == 42.5
    assert KEY.hex() not in page.text and "me@example.com" not in page.text
    from app.db import SessionLocal
    from app.models import CraftMachine
    s = SessionLocal()
    row = s.query(CraftMachine).one()
    assert KEY.hex() not in (row.secrets_enc or "") + json.dumps(row.status)
    s.close()


@pytest.mark.parametrize("code,words", [(26006, "wrong"), (100032, "puzzle"), (10000, "did not let the hub in")])
def test_a_sign_in_that_fails_says_why(client, monkeypatch, code, words):
    t, _ = _maker({"/v2/passport/login": lambda s: {"code": code, "data": None}})
    real = eufymake.sign_in
    monkeypatch.setattr(eufymake, "sign_in", lambda *a: real(*a, transport=t))
    r = client.post("/api/machines/v1", json={"model": "e1", "email": "a@example.com", "password": "x"})
    assert r.status_code == 422 and words in r.json()["detail"]


def test_reading_the_e1_asks_one_question(monkeypatch):
    import paho.mqtt.client as mqtt
    did = {"sub": [], "pub": []}

    class Fake:
        def __init__(self, *a, **k):
            pass

        def username_pw_set(self, u, p):
            did["user"] = (u, p)

        def tls_set_context(self, c):
            assert c.verify_mode == ssl.CERT_REQUIRED and c.check_hostname

        def connect(self, host, port, keepalive):
            did["to"] = (host, port)

        def subscribe(self, topics):
            did["sub"] = [t for t, _ in topics]
            self.on_subscribe(self)

        def publish(self, topic, payload):
            did["pub"].append((topic, eufymake.answer(KEY, payload)))
            for r in REPORTS:
                self.on_message(self, None, type("M", (), {"payload": _printer_says(r)}))

        def loop_start(self):
            self.on_connect(self, None, None, type("R", (), {"is_failure": did.get("refuse", False)})(), None)

        def loop_stop(self):
            pass
        disconnect = loop_stop
    monkeypatch.setattr(mqtt, "Client", Fake)
    who = {"key": KEY.hex(), "serial": "E1SN", "user_id": "u9", "email": "me@example.com"}
    t0 = time.monotonic()
    assert eufymake.read(who, "us")["state"] == "working" and time.monotonic() - t0 < 3
    assert did["to"] == ("make-mqtt.ankermake.com", 8789) and did["user"] == ("eufy_u9", "me@example.com")
    assert did["pub"] == [("/device/maker/E1SN/query", [{"commandType": 1027, "value": 0}])]
    assert not any("#" in t or "+" in t for t in did["sub"])
    did["refuse"] = True
    with pytest.raises(eufymake.NoAnswer, match="account"):
        eufymake.read(who, "us")
