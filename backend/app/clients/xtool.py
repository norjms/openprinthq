"""xTool lasers on the local network, read only: what the machine is and what it is doing.

There is no published API. How the machines talk was worked out by the ha-xtool project
(https://github.com/thecodingdad/ha-xtool, MIT, docs/PROTOCOL.md); this is a small client of our own that only asks.
Two generations of firmware exist for the same machine:

- "rest": plain HTTP on port 8080 (P2S before 40.22.011, F1 Ultra before 40.52.016).
- "ws": requests as JSON inside a TLS WebSocket on port 28900, each in a frame with checksums. Newer firmware may
  want its button pressed once before it answers; it then gives a token, which is kept.

Nothing here starts, stops, moves or changes anything.
"""
import asyncio
import base64
import json
import ssl
import time

import httpx

REST_PORT = 8080
WS_PORT = 28900
FIRST_KEY = base64.b64encode(b"makeblock-xtool").decode()       # the same for everybody: what the maker's own program introduces itself with
MODELS = {"p2s": "xTool P2S", "f1ultra": "xTool F1 Ultra"}
# The P2S answers its state at another address than the F series.
RUNTIME = {"p2s": "/v1/device/runningStatus", "f1ultra": "/v1/device/runtime-infos"}

STATES = {
    "P_BOOT": ("busy", "Starting up"), "P_INIT": ("busy", "Starting up"), "P_SLEEP": ("asleep", "Asleep"),
    "P_IDLE": ("idle", "Idle"), "P_WORK": ("idle", "Idle"),
    "P_READY": ("ready", "A job is loaded and waits for its start"),
    "P_ONLINE_READY_WORK": ("ready", "A job is loaded and waits for its start"),
    "P_OFFLINE_READY_WORK": ("ready", "A job is loaded and waits for its start"),
    "P_WORKING": ("working", "Working"), "P_PAUSE": ("paused", "Paused"), "P_HUNG": ("paused", "Paused"),
    "P_WORK_DONE": ("done", "The job is done"), "P_FINISH": ("done", "The job is done"),
    "P_MEASURE": ("busy", "Measuring"), "P_FRAMING": ("busy", "Showing the frame"),
    "P_FRAME_READY": ("ready", "Ready to show the frame"), "P_UPGRADE": ("updating", "Updating its firmware"),
    "P_WIFI_CONFIG": ("busy", "Setting up Wi-Fi"), "P_WORK_BUSY": ("busy", "Busy"),
    "P_ERROR": ("error", "It reports a problem. Look at the machine"),
    "P_EMERGENCY_STOP": ("error", "The emergency stop is pressed"),
}
WORK = {"WORKREADY": STATES["P_READY"], "WORKING": STATES["P_WORKING"], "WORKPAUSE": STATES["P_PAUSE"]}


class NoAnswer(Exception):
    """Nothing at that address speaks as an xTool."""


class NeedsButton(Exception):
    """The machine wants its button pressed before it talks to this hub."""


class PairingFailed(Exception):
    """The button was not pressed in time, or another program is connecting."""


def state_of(mode, sub=None) -> tuple[str, str]:
    m = str(mode or "").upper()
    if m == "WORK":
        return WORK.get(str(sub or "").upper(), ("unknown", "A state this hub does not know"))
    return STATES.get(m, ("unknown", "A state this hub does not know"))


def _facts(info: dict, running: dict, progress: dict | None, proto: str) -> dict:
    cur = running.get("curMode") if isinstance(running.get("curMode"), dict) else running
    state, text = state_of(cur.get("mode"), cur.get("subMode"))
    fw = info.get("firmware") if isinstance(info.get("firmware"), dict) else {}
    out = {"state": state, "text": text, "protocol": proto, "serial": str(info.get("sn") or info.get("snCode") or "") or None,
           "firmware": str(fw.get("package_version") or fw.get("master_h3_laserservice") or "") or None,
           "machine_name": str(info.get("deviceName") or info.get("machine_name") or "") or None}
    p = info.get("laserPower")
    if isinstance(p, list) and p and all(isinstance(x, (int, float, str)) for x in p):
        out["laser_w"] = [str(x) for x in p][:3]
    if state in ("working", "paused") and progress:
        t = next((progress[k] for k in ("workingTime", "time") if isinstance(progress.get(k), (int, float))), None)
        if t is not None and 0 <= t < 30 * 86400:
            out["elapsed_s"] = int(t)
    return out


# ------------------------------------------------------------------------------------------------ plain HTTP

def read_rest(host: str) -> dict:
    def get(c, path):
        r = c.get(path)
        if r.status_code != 200:
            return None
        try:
            d = r.json()
        except ValueError:
            return None
        d = d.get("data", d) if isinstance(d, dict) else None
        return d if isinstance(d, dict) else None
    try:
        with httpx.Client(base_url=f"http://{_url_host(host)}:{REST_PORT}", timeout=4, follow_redirects=False) as c:
            info = get(c, "/device/machineInfo")
            if not info or not (info.get("sn") or info.get("deviceName")):
                raise NoAnswer
            running = get(c, "/device/runningStatus") or {}
            cur = running.get("curMode") if isinstance(running.get("curMode"), dict) else {}
            working = state_of(cur.get("mode"), cur.get("subMode"))[0] in ("working", "paused")
            return _facts(info, running, get(c, "/processing/progress") if working else None, "rest")
    except httpx.HTTPError as e:
        raise NoAnswer from e


# ------------------------------------------------------------------------------------------- the WebSocket

def crc16(data: bytes) -> int:
    """CRC-16/ARC."""
    crc = 0
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def frame(payload: bytes, kind: int = 4) -> bytes:
    head = b"\xba\xbe" + len(payload).to_bytes(3, "big") + bytes([kind]) + crc16(payload).to_bytes(2, "big")
    return head + crc16(head).to_bytes(2, "big") + payload


def unframe(buf: bytes) -> tuple[list[tuple[int, bytes]], bytes]:
    """Every whole frame in buf, and what is left. A frame with a wrong checksum is skipped."""
    out, pos = [], 0
    while pos + 10 <= len(buf):
        if buf[pos:pos + 2] != b"\xba\xbe" or crc16(buf[pos:pos + 8]) != int.from_bytes(buf[pos + 8:pos + 10], "big"):
            pos += 1
            continue
        end = pos + 10 + int.from_bytes(buf[pos + 2:pos + 5], "big")
        if end > len(buf):
            break
        body = buf[pos + 10:end]
        if buf[pos + 5] & 0x80 or crc16(body) == int.from_bytes(buf[pos + 6:pos + 8], "big"):
            out.append((buf[pos + 5] & 0x7F, body))
        pos = end
    return out, buf[pos:]


class Refused(Exception):
    def __init__(self, code: int, data: dict):
        super().__init__(f"code {code}")
        self.code, self.data = code, data


class Socket:
    """One connection: introduce, ask, close.

    The asyncio client on an event loop of its own, not websockets' threaded one: that one reads and writes the same TLS
    connection from two threads, and now and then the reading one kept the other from ever sending."""

    def __init__(self, host: str, token: str | None = None):
        self.host, self.token, self.session = host, token or "", ""
        self.n, self.buf, self.ws, self.loop = 0, b"", None, asyncio.new_event_loop()

    def __enter__(self):
        from websockets.asyncio.client import connect
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        tls.check_hostname, tls.verify_mode = False, ssl.CERT_NONE     # each machine made its own certificate
        try:
            async def go():
                return await connect(f"wss://{_url_host(self.host)}:{WS_PORT}/websocket?id={int(time.time() * 1000)}&function=instruction",
                                     ssl=tls, open_timeout=5, close_timeout=2, max_size=4 * 2 ** 20, proxy=None, ping_interval=None)
            self.ws = self.loop.run_until_complete(go())
        except Exception as e:  # noqa: BLE001  (refused, no route, not TLS, not a WebSocket: all of them mean "not here")
            self.loop.close()
            raise NoAnswer from e
        return self

    def __exit__(self, *_):
        try:
            self.loop.run_until_complete(self.ws.close())
        except Exception:  # noqa: BLE001
            pass
        finally:
            self.loop.close()

    def ask(self, url: str, data: dict | None = None, params: dict | None = None, timeout: float = 5) -> dict:
        self.n += 1
        msg = {"type": "request", "method": "GET", "url": url, "params": params or {}, "data": data or {},
               "timestamp": int(time.time() * 1000), "transactionId": self.n}
        if self.session:
            msg["sessionToken"] = self.session
        end = time.monotonic() + timeout
        try:
            self.loop.run_until_complete(self.ws.send(frame(json.dumps(msg, separators=(",", ":")).encode())))
            while (left := end - time.monotonic()) > 0:
                got = self.loop.run_until_complete(asyncio.wait_for(self.ws.recv(), left))
                self.buf += got if isinstance(got, bytes) else b""
                frames, self.buf = unframe(self.buf)
                for _, body in frames:
                    try:
                        d = json.loads(body)
                    except ValueError:
                        continue
                    if not isinstance(d, dict) or d.get("type") != "response":
                        continue                                   # what the machine tells everybody by itself
                    inner = d.get("data") if isinstance(d.get("data"), dict) else {}
                    if d.get("transactionId", inner.get("transactionId")) != self.n:
                        continue
                    if d.get("code", 0):
                        raise Refused(int(d["code"]), inner)
                    return inner
        except Refused:
            raise
        except Exception as e:  # noqa: BLE001  (closed, timed out)
            raise NoAnswer from e
        raise NoAnswer

    def hello(self, wait_s: float = 0) -> None:
        """Introduce this hub. With wait_s, wait that long for somebody to press the machine's button."""
        try:
            r = self.ask("/v1/user/parity", {"userID": "mk-guest", "userKey": FIRST_KEY, "timezone": "UTC", "token": self.token})
        except Refused as e:
            if e.code != 406:
                raise PairingFailed if e.code in (409, 503) else NoAnswer from e
            r = {"authState": "DENIED"}
        if r.get("authState") in ("DENIED", "WAITING_BUTTON_CONFIRM"):
            if not wait_s:
                raise NeedsButton
            r = self._button(wait_s)
        self.session = str(r.get("sessionToken") or "")
        self.token = str(r.get("token") or "") or self.token

    def _button(self, wait_s: float) -> dict:
        end = time.monotonic() + wait_s
        while time.monotonic() < end:
            time.sleep(1)
            try:
                return self.ask("/v1/user/auth-status", timeout=max(1.0, end - time.monotonic()))
            except Refused as e:
                if e.code in (409, 410, 503):
                    raise PairingFailed from e
            except NoAnswer as e:
                raise PairingFailed from e
        raise PairingFailed


def read_ws(host: str, model: str, token: str | None = None, wait_s: float = 0) -> dict:
    with Socket(host, token) as s:
        s.hello(wait_s)

        def get(url, **kw):
            try:
                return s.ask(url, **kw)
            except Refused:
                return {}
        info = get("/v1/device/machineInfo")
        running = get(RUNTIME[model])
        if not running:                                            # a model or firmware with the other address
            running = get(next(u for m, u in RUNTIME.items() if m != model))
        cur = running.get("curMode") if isinstance(running.get("curMode"), dict) else {}
        working = state_of(cur.get("mode"), cur.get("subMode"))[0] in ("working", "paused")
        out = _facts(info, running, get("/v1/processing/progress") if working else None, "ws")
        if model == "f1ultra":
            lid = get("/v1/peripheral/param", params={"type": "gap"}).get("state")
            if lid in ("on", "off"):
                out["lid"] = "closed" if lid == "on" else "open"
        if s.token and s.token != (token or ""):
            out["token"] = s.token
        return out


def read(host: str, model: str, protocol: str | None = None, token: str | None = None) -> dict:
    """What the machine is and does. protocol is what answered last time; the other one is tried after it, because a
    firmware update moves a machine from the first to the second."""
    order = ["ws", "rest"] if protocol == "ws" else ["rest", "ws"]
    for p in order:
        try:
            return read_rest(host) if p == "rest" else read_ws(host, model, token)
        except NoAnswer:
            continue
    raise NoAnswer


def pair(host: str, model: str, wait_s: float = 30) -> dict:
    return read_ws(host, model, None, wait_s)


def _url_host(host: str) -> str:
    return f"[{host}]" if ":" in host else host
