"""Shared plumbing for the hub's slicer service: settings, auth, job folders, process runner."""
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
from pathlib import Path

from fastapi import Header, HTTPException

WORK = Path(os.environ.get("WORK_DIR", "/work"))
TOKEN = os.environ.get("SLICER_TOKEN", "")
# Slices at the same time: one on a small machine, up to three on a large one, unless told.
def _slots() -> int:
    """A slice takes about 1 GB, more for a large model, and 2 GB of the machine is the rest of the hub's."""
    try:
        memory = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (ValueError, OSError):
        memory = 0
    return max(1, min(3, (os.cpu_count() or 1) // 4, int((memory - 2e9) / 1.5e9)))


MAX_JOBS = int(os.environ.get("SLICER_CONCURRENCY") or _slots())
TIMEOUT = int(os.environ.get("SLICER_TIMEOUT", "1800"))
KEEP_HOURS = int(os.environ.get("SLICER_KEEP_HOURS", "48"))
RESULTS = WORK / "results"
MODEL_EXT = (".stl", ".3mf", ".step", ".stp", ".obj", ".amf")
slots = threading.BoundedSemaphore(MAX_JOBS)


def auth(authorization: str = Header(default="")):
    if not TOKEN:
        raise HTTPException(503, "SLICER_TOKEN is not set")
    if not secrets.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "bad token")


def safe_name(n: str) -> str:
    return re.sub(r"[^A-Za-z0-9._ -]+", "_", n)[:120] or "model"


def run(cmd: list[str], cwd: Path, env: dict | None = None, timeout: int | None = None) -> tuple[int, str, str]:
    if not slots.acquire(timeout=600):
        raise HTTPException(503, "slicer busy")
    try:
        p = subprocess.run(cmd, cwd=cwd, env={**os.environ, **(env or {})}, capture_output=True, text=True,
                           timeout=timeout or TIMEOUT)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired as e:
        out = e.stdout.decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        return -999, out, "timed out"
    finally:
        slots.release()


def run_quick(cmd: list[str], cwd: Path | None = None, env: dict | None = None, timeout: int = 120) -> tuple[int, str, str]:
    """Short helper commands (inspection, queries) that don't take a slicing slot."""
    try:
        p = subprocess.run(cmd, cwd=cwd, env={**os.environ, **(env or {})}, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return -999, "", "timed out"


def write_meta(job: Path, meta: dict):
    (job / "meta.json").write_text(json.dumps(meta, indent=1))


def janitor():
    while True:
        cutoff = time.time() - KEEP_HOURS * 3600
        if RESULTS.exists():
            for d in RESULTS.iterdir():
                try:
                    if d.stat().st_mtime < cutoff:
                        shutil.rmtree(d, ignore_errors=True)
                except OSError:
                    pass
        time.sleep(3600)
