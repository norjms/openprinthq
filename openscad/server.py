"""An OpenSCAD script (.scad) made into an STL with the values a person chose.

  GET  /   {"version": "2021.01"}
  POST /   {"files": [{"name": "plate.scad", "text": "..."}, ...], "values": {"width": 40}}
           The script comes first, then the scripts it uses. Answers the STL, or {"message", "details"} with status 422.
  POST /letters  {"text": "Zoe", "fonts": ["Liberation Sans", ""]}
           Answers {"fonts": [{"font", "missing"}]}: the letters each font lacks. OpenSCAD draws an empty box for one and
           says nothing. A font without a name is OpenSCAD's own choice.

A script comes from the internet and can ask for endless work. OpenSCAD therefore runs as nobody, with an empty
environment, in a folder made for this one request, for a limited time and with limited memory.
"""
import json
import math
import os
import re
import resource
import shutil
import signal
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

OPENSCAD = os.environ.get("OPENSCAD_PATH", "openscad")
SECONDS = int(os.environ.get("OPENSCAD_SECONDS", "180"))
MEMORY = 3 * 1024 ** 3
MAX_BODY, MAX_STL, MAX_FILES, MAX_VALUES = 20_000_000, 400_000_000, 30, 300
FILE = re.compile(r"\w[\w .()+-]{0,150}\.scad", re.I | re.A)
NAME = re.compile(r"\$?[A-Za-z_][A-Za-z0-9_]{0,99}")
SAID = re.compile(r"^(ERROR|WARNING|TRACE)|top level object|Can't")
DEFAULT_FONT = "Liberation Sans:style=Regular"           # OpenSCAD's, for a text() that names none
PLACES = threading.BoundedSemaphore(int(os.environ.get("OPENSCAD_AT_ONCE", "2")))


class Refused(Exception):
    def __init__(self, status: int, message: str, details: str = ""):
        super().__init__(message)
        self.status, self.details = status, details


def _number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def literal(v) -> str:
    """A value as OpenSCAD writes it. Only plain values: nothing here can add to the script."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if _number(v):
        return repr(v)
    if isinstance(v, str) and len(v) <= 2000:
        v = re.sub(r"[\x00-\x08\x0b-\x1f]", "", v)
        return '"' + v.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\t", "\\t") + '"'
    if isinstance(v, list) and len(v) <= 16 and all(_number(x) for x in v):
        return "[" + ",".join(repr(x) for x in v) + "]"
    raise Refused(400, "A value is a number, a text, true or false, or a list of numbers.")


def read(body: bytes) -> tuple[list[tuple[str, str]], list[str]]:
    try:
        asked = json.loads(body)
        files = [(f["name"], f["text"]) for f in asked["files"]]
        values = asked.get("values") or {}
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError) as e:
        raise Refused(400, "The request could not be read.") from e
    if not files or len(files) > MAX_FILES or not isinstance(values, dict) or len(values) > MAX_VALUES:
        raise Refused(400, "Send one to 30 .scad files, and at most 300 values.")
    for name, text in files:
        if not isinstance(name, str) or not isinstance(text, str) or not FILE.fullmatch(name):
            raise Refused(400, "Only .scad files with plain names are taken.")
    defines = []
    for name, v in values.items():
        if not NAME.fullmatch(name):
            raise Refused(400, f"{name[:40]} is not a name OpenSCAD knows.")
        defines += ["-D", f"{name}={literal(v)}"]
    return files, defines


def _limits():
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))
    resource.setrlimit(resource.RLIMIT_CPU, (SECONDS, SECONDS))
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_STL, MAX_STL))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.nice(10)


def _env(home: str) -> dict:
    return {"HOME": home, "PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "QT_QPA_PLATFORM": "offscreen"}


def run(args: list[str], cwd: str, seconds: int) -> tuple[int | None, str]:
    """The exit code, or None for one that took too long, and what it said."""
    p = subprocess.Popen([OPENSCAD, *args], cwd=cwd, env=_env(cwd), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=open(os.path.join(cwd, "said"), "wb"), preexec_fn=_limits, start_new_session=True)
    try:
        code = p.wait(seconds)
    except subprocess.TimeoutExpired:
        code = None
        os.killpg(p.pid, signal.SIGKILL)
        p.wait()
    with open(os.path.join(cwd, "said"), "rb") as f:
        said = f.read(200_000).decode("utf-8", "replace")
    return (None if code == -signal.SIGXCPU else code), said


def why(said: str, folder: str) -> str:
    """The lines that say what went wrong, without the folder of this request."""
    lines = [x for x in said.splitlines() if SAID.search(x)][:12]
    return "\n".join(lines).replace(folder + "/", "").replace(folder, "")[:2000]


def make(body: bytes) -> bytes:
    files, defines = read(body)
    if not PLACES.acquire(blocking=False):
        raise Refused(429, "Other models are being made already. Try again in a moment.")
    folder = tempfile.mkdtemp(prefix="scad-")
    try:
        for name, text in reversed(files):               # the script itself last, so that no other file takes its place
            at = os.path.normpath(os.path.join(folder, name))
            if not at.startswith(folder + os.sep):
                raise Refused(400, "Only .scad files with plain names are taken.")
            with open(at, "w", encoding="utf-8") as f:
                f.write(text)
        out = Path(folder, "out.stl")
        code, said = run(["-o", str(out), "--export-format", "binstl", *defines, str(Path(folder, files[0][0]))], folder, SECONDS)
        if code is None:
            raise Refused(422, f"This model took longer than {SECONDS} seconds, so it was stopped.", why(said, folder))
        if code or not out.is_file() or out.stat().st_size <= 84:
            flat = "not a 3D object" in said
            raise Refused(422, "This script draws something flat, not a 3D model." if flat else "OpenSCAD could not make this model.",
                          why(said, folder))
        return out.read_bytes()
    finally:
        PLACES.release()
        shutil.rmtree(folder, ignore_errors=True)


def _has(font: str) -> tuple[str, list[tuple[int, int]]]:
    """The font OpenSCAD ends up with for this name, and the letters it has."""
    try:
        said = subprocess.run(["fc-match", "-f", "%{family[0]}|%{charset}", "--", font or DEFAULT_FONT], capture_output=True,
                              text=True, timeout=20, check=True, env=_env("/tmp")).stdout
    except (OSError, subprocess.SubprocessError) as e:
        raise Refused(503, "The fonts could not be read.") from e
    family, _, ranges = said.partition("|")
    ends = [x.split("-") for x in ranges.split()]
    return family, [(int(x[0], 16), int(x[-1], 16)) for x in ends]


def letters(body: bytes) -> bytes:
    try:
        asked = json.loads(body)
        text, fonts = asked["text"], asked.get("fonts") or [""]
        plain = isinstance(text, str) and isinstance(fonts, list) and all(isinstance(f, str) and "\0" not in f for f in fonts)
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError) as e:
        raise Refused(400, "The request could not be read.") from e
    if not plain or len(text) > 2000 or len(fonts) > 10 or any(len(f) > 200 for f in fonts):
        raise Refused(400, "Send a text and at most 10 fonts.")
    out = []
    for f in fonts:
        family, has = _has(f)
        lacks = [c for c in dict.fromkeys(text) if not c.isspace() and not any(a <= ord(c) <= b for a, b in has)]
        out.append({"font": family, "missing": "".join(lacks)})
    return json.dumps({"fonts": out}).encode()


def version() -> str:
    with tempfile.TemporaryDirectory() as home:           # it stops without a home it can write to
        said = subprocess.run([OPENSCAD, "--version"], capture_output=True, text=True, timeout=20, check=False, env=_env(home))
    m = re.search(r"version ([\w.]+)", said.stderr + said.stdout)
    return m[1] if m else ""


class Handler(BaseHTTPRequestHandler):
    server_version, sys_version, timeout = "openprinthq-openscad", "", 60
    openscad = ""

    def _send(self, status: int, data: bytes, kind: str = "application/json"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802
        self._send(200, json.dumps({"version": self.openscad}).encode())

    def do_POST(self):  # noqa: N802
        try:
            size = self.headers.get("Content-Length") or ""
            if not size.isdigit() or int(size) > MAX_BODY:
                self.close_connection = True
                raise Refused(413, "These scripts are too large.")
            body = self.rfile.read(int(size))
            if self.path.rstrip("/").endswith("/letters"):
                self._send(200, letters(body))
            else:
                self._send(200, make(body), "model/stl")
        except Refused as e:
            self._send(e.status, json.dumps({"message": str(e), "details": e.details}).encode())

    def log_message(self, form, *args):
        if self.command != "GET":
            super().log_message(form, *args)


if __name__ == "__main__":
    Handler.openscad = version()
    if not Handler.openscad:
        raise SystemExit("OpenSCAD does not run here")
    print(f"OpenSCAD {Handler.openscad} on port 8000", flush=True)
    ThreadingHTTPServer(("", 8000), Handler).serve_forever()
