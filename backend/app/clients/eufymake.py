"""The eufyMake E1 UV printer, read only: what it is doing, how far it is, and its inks.

There is no published API. The printer reports to its maker's message service (MQTT over TLS), and whoever owns it can
listen there with their account. What is known about it comes from the liberatedbread protocol notes (Apache-2.0) and
the eufymake-e1 monitor (MIT); this is a small client of our own.

- sign_in: once, with the owner's email and password. It answers the owner's printers, each with the key its messages
  are locked with. The password is sealed for the maker's server, used once and never kept.
- read: connect, ask for a full report, listen a few seconds, leave. The one thing ever sent to the printer is the
  question "how are you" (command 1027).
"""
import base64
import json
import ssl
import threading
import time
import uuid

import httpx
from cryptography.hazmat.primitives import padding, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

MODELS = {"e1": "eufyMake E1"}
REGIONS = {"us": ("https://make-app.ankermake.com", "make-mqtt.ankermake.com", "US"),
           "eu": ("https://make-app-eu.ankermake.com", "make-mqtt-eu.ankermake.com", "DE")}
PORT = 8789
IV = b"3DPrintAnkerMake"
# The maker's sign-in server's public key, the same in all its programs: the password is sealed so only it can read it.
SERVER_KEY = ("04c5c00c4f8d1197cc7c3167c52bf7acb054d722f0ef08dcd7e0883236e0d72a3868d9750cb47fa4619248f3d83f0f662671dadc6e2d31"
              "c2f41db0161651c7c076")
# The message service's own certificate. It is not signed by a known authority, so the hub trusts this one and no other.
CERT = """-----BEGIN CERTIFICATE-----
MIIDwTCCAqmgAwIBAgIJAKrbZvWARI3BMA0GCSqGSIb3DQEBCwUAMHUxCzAJBgNV
BAYTAkNOMREwDwYDVQQIDAhTaGVuemhlbjERMA8GA1UEBwwIU2hlbnpoZW4xEjAQ
BgNVBAoMCWFua2VybWFrZTESMBAGA1UECwwJYW5rZXJtYWtlMRgwFgYDVQQDDA8q
LmFua2VybWFrZS5jb20wIBcNMjIwNjE3MDMwNzU5WhgPMjEyMjA1MjQwMzA3NTla
MHUxCzAJBgNVBAYTAkNOMREwDwYDVQQIDAhTaGVuemhlbjERMA8GA1UEBwwIU2hl
bnpoZW4xEjAQBgNVBAoMCWFua2VybWFrZTESMBAGA1UECwwJYW5rZXJtYWtlMRgw
FgYDVQQDDA8qLmFua2VybWFrZS5jb20wggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAw
ggEKAoIBAQC8JWJzdVJFqrarK5oMCF8nI5QZ2nebs9df6CQHuSZCOmGCav5sDDFt
5IGhQ6G44++YNexC10kwxy10fOzIT6cZWnQrYQPBfS0y7G+yu/GPe9vXMWwkIcWv
hg8xAO+/m5C/QAj4BOVTXVl5spuBGX644P3eErV+tUDwb1U2K6mMzmaJ7SZqkmiw
QKfTK1KxH7oczcxjDtdbNdtpa1Rm3IUCCI2eAOQTlDHlKGGM2T+e6qQRCUQYqkiY
jG+3ugTzHMe6FMzOB1EjG0bZDemQwgUdBJexLgxrJe4jsVcuP75DfrV0NL/Drrmt
uJax3V4tu5Yx1RQCWqGTNPOahpS+qD+NAgMBAAGjUjBQMA4GA1UdDwEB/wQEAwID
iDATBgNVHSUEDDAKBggrBgEFBQcDATApBgNVHREEIjAggg1hbmtlcm1ha2UuY29t
gg8qLmFua2VybWFrZS5jb20wDQYJKoZIhvcNAQELBQADggEBALF/VDyZ21IdFejE
awLriK+Xo78k1yqf2YKWYSDMEJPXXHfbkHZTU0IL+K9kToN19sObuWPA1oE2iyKp
h4nKVDjy56Ntgt5lXeSTN08jlD0PzuuGfzPVxMrky8sp14pFT+Kw2HOEMLU6Hxj0
WjpprKRbl1oI8JoksYNzCSelIItokA8CI3/p1j5FyWxok99sVvNUfjG9iaV74Nuh
kY/1nm0T0aMPZKpcS0xS0JwA0tsySdDJP5t1KgmDa5D0hIhXuAJWGwUvg15vSyme
bk3IO48Nh8QOG8PwGebPus1nnvKCbG6+iJaWp/PqSqNCzx/Nht+Tfi413dIc3exF
LX0ZR20=
-----END CERTIFICATE-----
"""

STATES = {
    (0, 0): ("idle", "Idle"), (2, 1): ("busy", "Receiving a print"), (2, 2): ("ready", "A print waits for its start"),
    (2, 3): ("paused", "Paused"), (2, 4): ("working", "Printing"), (2, 6): ("busy", "Priming the print head"),
    (4, 1): ("working", "Printing its test print"), (4, 7): ("busy", "Scanning the bed"),
    (5, 1): ("busy", "Cleaning"), (5, 2): ("busy", "Cleaning, about nine minutes"), (5, 3): ("busy", "Filling with ink"),
    (5, 7): ("busy", "Cleaning by itself"), (5, 9): ("busy", "Moistening the print head"),
    (5, 10): ("busy", "Deep cleaning by itself"), (5, 17): ("busy", "Recovering the white ink"),
    (5, 23): ("busy", "Cleaning, about three minutes"), (5, 24): ("busy", "Deep cleaning, about 45 minutes"),
    (6, 1): ("updating", "Updating its firmware"), (7, 0): ("busy", "Moving"), (7, 1): ("busy", "Moving"),
    (8, 0): ("busy", "Taking a picture of the bed"), (9, 0): ("busy", "Checking itself"),
    (10, 0): ("error", "Check the ink cartridges"),
    (13, 0): ("error", "It needs a fill with ink before it prints"), (13, 1): ("error", "It needs a fill with ink before it prints"),
}
BROAD = {0: ("idle", "Idle"), 2: ("working", "Busy with a print"), 4: ("working", "Printing its test print"),
         5: ("busy", "Looking after itself"), 7: ("busy", "Moving"), 8: ("busy", "Checking before a print"),
         10: ("error", "It reports a problem. Look at the printer")}
INKS = (("Cyan", "#00AEEF"), ("Magenta", "#EC008C"), ("Yellow", "#FFF200"), ("Black", "#231F20"), ("White", "#FFFFFF"),
        ("Gloss", "#D9E3E8"))
WRONG = {26006, 26108, 26156}


class SignInError(Exception):
    """The maker's server said no; the text is for the person."""


class NeedsCode(Exception):
    """It mailed a code. step goes along with the next try."""

    def __init__(self, step: str):
        super().__init__("code")
        self.step = step


class NoAnswer(Exception):
    pass


# ------------------------------------------------------------------------------------------------ signing in

def seal(password: str) -> tuple[str, str]:
    """The password as only the maker's server can read it, and the public key it needs for that."""
    mine = ec.generate_private_key(ec.SECP256R1())
    theirs = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), bytes.fromhex(SERVER_KEY))
    key = mine.exchange(ec.ECDH(), theirs)
    public = mine.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.b64encode(_aes(key, key[:16], password.encode())).decode(), public.hex()


def sign_in(email: str, password: str, region: str, code: str | None = None, step: str | None = None, transport=None) -> list[dict]:
    """The account's printers: [{serial, name, model, key, user_id, email}]."""
    host, _, country = REGIONS[region]
    sealed, public = seal(password)
    body = {"email": email.strip().lower(), "password": sealed, "client_secret_info": {"public_key": public}, "ab": country}
    head = {"App_name": "anker_make", "Model_type": "PC"}
    if code and step:
        body["verify_code"] = code.strip()
        head |= {"X-Auth-Token": step, "Country": country}
    try:
        with httpx.Client(base_url=host, timeout=15, follow_redirects=False, transport=transport) as c:
            d = c.post("/v2/passport/login", json=body, headers=head).json()
            n, data = int(d.get("code", -1)), d.get("data") or {}
            if n in WRONG:
                raise SignInError("The email or password is wrong, or the account belongs to the other region.")
            if n in (100032, 100033):
                raise SignInError("eufyMake asks for a picture puzzle after several wrong tries. Sign in once in the eufyMake "
                                  "app, wait some minutes, and try again here.")
            if n in (26050, 26123, 26051):
                raise SignInError("That code is wrong or too old. Try again to get a new one.")
            if n == 100023:
                raise SignInError("Too many tries. Wait a while and try again.")
            if (data.get("fa_info") or {}).get("step") == 26052 or n == 26052:
                raise NeedsCode(str(data.get("auth_token") or ""))
            if n != 0 or not data.get("auth_token"):
                raise SignInError("eufyMake did not let the hub in. Sign in once in the eufyMake app and try again.")
            r = c.post("/v1/app/query_fdm_list", json={}, headers={**head, "X-Auth-Token": data["auth_token"]}).json()
    except (httpx.HTTPError, ValueError, AttributeError, TypeError) as e:
        raise SignInError("eufyMake's server did not answer. Try again in a minute.") from e
    out = []
    for p in r.get("data") or []:
        key = str(p.get("secret_key") or "")
        if p.get("station_sn") and len(key) == 64:
            out.append({"serial": str(p["station_sn"]), "name": str(p.get("station_name") or ""), "model": str(p.get("station_model") or ""),
                        "key": key, "user_id": str(data.get("user_id") or ""), "email": str(data.get("email") or body["email"])})
    return out


# -------------------------------------------------------------------------------------------------- messages

def _aes(key: bytes, iv: bytes, data: bytes, out: bool = False) -> bytes:
    c = Cipher(algorithms.AES(key), modes.CBC(iv))
    if out:
        d = c.decryptor()
        u = padding.PKCS7(128).unpadder()
        return u.update(d.update(data) + d.finalize()) + u.finalize()
    p = padding.PKCS7(128).padder()
    e = c.encryptor()
    return e.update(p.update(data) + p.finalize()) + e.finalize()


def _xor(b: bytes) -> int:
    x = 0
    for v in b:
        x ^= v
    return x


def question(key: bytes, ask: dict, guid: str | None = None) -> bytes:
    body = _aes(key, IV, json.dumps(ask, separators=(",", ":")).encode())
    head = b"MA" + (64 + len(body) + 1).to_bytes(2, "little") + bytes([5, 1, 2, 5, 0x46, 0xC0, 0, 0]) + bytes(4)
    f = head + (guid or str(uuid.uuid4())).encode().ljust(37, b"\0") + bytes(11) + body
    return f + bytes([_xor(f)])


def answer(key: bytes, f: bytes) -> list[dict]:
    """The reports in one message; [] for anything that is not whole or not for this key."""
    wide = 2 if f[:2] == b"MB" else 0
    if f[:2] not in (b"MA", b"MB") or len(f) < 41 or int.from_bytes(f[2:4 + wide], "little") != len(f) or _xor(f):
        return []
    if f[9 + wide] != 0xC0:
        return []                                                  # a part of a longer message
    body = f[(64 if f[6 + wide] == 2 else 24) + wide:-1]
    if not body or len(body) % 16:
        return []
    try:
        d = json.loads(_aes(key, IV, body, out=True))
    except ValueError:
        return []
    return [x for x in (d if isinstance(d, list) else [d]) if isinstance(x, dict) and isinstance(x.get("commandType"), int)]


def _pct(v, scale=1.0):
    return round(v * scale, 1) if isinstance(v, (int, float)) and 0 <= v * scale <= 100 else None


def facts(reports: list[dict]) -> dict:
    """What the page shows, from the printer's reports. The later report of a kind counts."""
    last = {}
    for r in reports:
        last[r["commandType"]] = r
    s = last.get(1000) or {}
    s = s["status"] if isinstance(s.get("status"), dict) else s
    pair = (s.get("state"), s.get("step"))
    state, text = STATES.get(pair) or BROAD.get(pair[0]) or ("unknown", "A state this hub does not know")
    out = {"state": state, "text": text}
    p = last.get(1001) or {}
    if state in ("working", "paused"):
        out["progress"] = _pct(p.get("progress"), 0.01)
        for k, name in (("time", "left_s"), ("totalTime", "elapsed_s")):
            if isinstance(p.get(k), (int, float)) and 0 <= p[k] < 30 * 86400:
                out[name] = int(p[k])
    inks = last.get(1100) or {}
    ink = inks.get("ink") if isinstance(inks.get("ink"), dict) else {}
    left, there = ink.get("leftInk") or [], ink.get("status") or []
    if isinstance(left, list) and len(left) == len(INKS):
        out["supplies"] = [{"label": n, "color": c, "percent": None if i < len(there) and there[i] == 0 else _pct(left[i], 0.01),
                            "missing": i < len(there) and there[i] == 0} for i, (n, c) in enumerate(INKS)]
    waste = inks.get("wasteInk") if isinstance(inks.get("wasteInk"), dict) else {}
    w = waste.get("leftInk")
    w = w[0] if isinstance(w, list) and w else w
    if _pct(w, 0.01) is not None:
        out["waste_full"] = round(100 - w * 0.01, 1)
    return out


def tls() -> ssl.SSLContext:
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    c.load_verify_locations(cadata=CERT)
    c.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    return c


def read(who: dict, region: str, wait_s: float = 6) -> dict:
    """who: what sign_in answered for this printer."""
    import paho.mqtt.client as mqtt
    key, sn, uid = bytes.fromhex(who["key"]), who["serial"], who["user_id"]
    got, enough, refused = [], threading.Event(), []
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, reconnect_on_failure=False,
                    client_id=f"pc_macos_AnkerMakeStudio_direct_{uid}_{uuid.uuid4().hex[:12]}_{int(time.time() * 1000)}")
    c.username_pw_set(f"eufy_{uid}", who["email"])
    c.tls_set_context(tls())

    def on_connect(cl, _u, _f, reason, _p):
        if reason.is_failure:
            refused.append(str(reason))
            enough.set()
            return
        cl.subscribe([(f"/phone/maker/{sn}/{t}", 0) for t in ("notice", "command/reply", "query/reply", "change_notice")])

    def on_subscribe(cl, *_):
        cl.publish(f"/device/maker/{sn}/query", question(key, {"commandType": 1027, "value": 0}))

    def on_message(_c, _u, m):
        got.extend(answer(key, m.payload))
        kinds = {r["commandType"] for r in got}
        if {1000, 1100} <= kinds:
            enough.set()
    c.on_connect, c.on_subscribe, c.on_message = on_connect, on_subscribe, on_message
    try:
        c.connect(REGIONS[region][1], PORT, keepalive=60)
    except (OSError, ValueError) as e:
        raise NoAnswer("server") from e
    c.loop_start()
    try:
        if enough.wait(wait_s) and not refused:
            time.sleep(0.4)                                        # the report comes as some 27 messages in a row
    finally:
        c.disconnect()
        c.loop_stop()
    if refused:
        raise NoAnswer("account")
    if not any(r["commandType"] == 1000 for r in got):
        raise NoAnswer("printer")
    return facts(got)
