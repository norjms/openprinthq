"""The hub's slicer service: a thin HTTP wrapper around OrcaSlicer's command line.

It is in the farm's slicing image, beside the API the farm's engine uses, and runs as a container of its own
(uvicorn hub.main:app). The hub's client is backend/app/clients/slicer_api.py. The hub talks to it over HTTP only.

GET  /health                                  engines, versions, busy slots (no auth)
GET  /engines                                 engines with versions and profile bundles
GET  /presets/machines?engine=&q=             printer presets
GET  /presets/{print|material}?engine=&machine=&process=&filament_type=
GET  /presets/resolve/{kind}?engine=&name=
POST /slice        multipart: file=<model>..., spec=<json>
POST /inspect      multipart: file=<model>, what=mesh|paint  (OrcaSlicer: faces to rest on, painted colours)
GET  /results/{id}, GET /results/{id}/{file}, DELETE /results/{id}
"""
import json
import logging
import shutil
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from . import engine_orca
from .common import MAX_JOBS, MODEL_EXT, RESULTS, WORK, auth, janitor, safe_name, slots, write_meta

log = logging.getLogger("slicer")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

ENGINES = {e.NAME: e for e in (engine_orca,) if e.available()}


@asynccontextmanager
async def started(_: FastAPI):
    RESULTS.mkdir(parents=True, exist_ok=True)
    if "orca" in ENGINES:
        engine_orca.install(WORK)
    threading.Thread(target=janitor, daemon=True).start()
    log.info("engines: %s", {k: e.version() for k, e in ENGINES.items()})
    yield


app = FastAPI(title="OpenPrintHQ hub slicer", version="2.1", lifespan=started)


def pick_engine(name: str | None):
    name = name or ("orca" if "orca" in ENGINES else next(iter(ENGINES), None))
    if name not in ENGINES:
        raise HTTPException(400, f"engine {name!r} is not installed here; available: {', '.join(ENGINES) or 'none'}")
    return ENGINES[name]


def _engines_view():
    return {k: {"name": k, "label": e.LABEL, "version": e.version()} for k, e in ENGINES.items()}


@app.get("/health")
def health():
    return {"ok": bool(ENGINES), "engines": {k: e.version() for k, e in ENGINES.items()},
            "orca": engine_orca.version() if "orca" in ENGINES else None,
            "busy": MAX_JOBS - slots._value, "slots": MAX_JOBS}


@app.get("/engines", dependencies=[Depends(auth)])
def engines():
    return _engines_view()


@app.get("/presets/machines", dependencies=[Depends(auth)])
def machines(q: str = "", engine: str | None = None):
    return pick_engine(engine).machines(q)


@app.get("/presets/resolve/{kind}", dependencies=[Depends(auth)])
def resolve(kind: str, name: str, engine: str | None = None):
    r = pick_engine(engine).resolve(kind, name)
    if not r:
        raise HTTPException(404)
    return r


@app.get("/presets/{kind}", dependencies=[Depends(auth)])
def presets(kind: str, machine: str, filament_type: str | None = None, process: str | None = None, engine: str | None = None):
    return pick_engine(engine).presets(kind, machine, filament_type, process)


def _save_uploads(job: Path, uploads: list[UploadFile]) -> list[Path]:
    names = [Path(u.filename or "model.stl").name for u in uploads]
    if not names or not all(n.lower().endswith(MODEL_EXT) for n in names):
        raise HTTPException(400, "send STL, 3MF, STEP, OBJ or AMF files")
    if sum(n.lower().endswith(".3mf") for n in names) > 1:
        raise HTTPException(400, "send at most one 3MF project per slice")
    out = []
    for u, n in zip(uploads, names):
        target = job / "in" / safe_name(n)
        target.parent.mkdir(parents=True, exist_ok=True)
        with open(target, "wb") as fh:
            shutil.copyfileobj(u.file, fh, 1 << 20)
        out.append(target)
    return out


@app.post("/slice", dependencies=[Depends(auth)])
async def slice_model(file: list[UploadFile] = File(...), spec: str = Form("{}")):
    """spec: {"engine": "orca", "machine": "<printer preset>", "machine_config": <imported printer>,
              "process": "<print preset>", "filaments": [...], "machine_overrides": {}, "process_overrides": {},
              "filament_overrides": [{}...], "plate": 0, "arrange": true, "orient": false, "ground_largest_face": false,
              "ground_face_normal": [x,y,z], "copies": 1, "scale": null, "repair": false, "strict": false,
              "metadata": {"hub_model": "M1185", ...}, "output_name": "..."}"""
    from starlette.concurrency import run_in_threadpool
    try:
        sp = json.loads(spec or "{}")
    except ValueError:
        raise HTTPException(400, "spec is not JSON")
    e = pick_engine(sp.get("engine"))
    uploads = file if isinstance(file, list) else [file]
    jid = uuid.uuid4().hex
    job = RESULTS / jid
    (job / "out").mkdir(parents=True)
    try:
        models = _save_uploads(job, uploads)
        fname = sp.get("output_name") or models[0].name
        started = time.time()
        res = await run_in_threadpool(e.slice, job, jid, sp, models, fname, WORK)
    except HTTPException:
        shutil.rmtree(job, ignore_errors=True)
        raise
    meta = {"id": jid, "engine": e.NAME, "engine_version": e.version(), "seconds": round(time.time() - started, 1),
            "orca": engine_orca.version() if e.NAME == "orca" else None, **res}
    write_meta(job, meta)
    shutil.rmtree(job / "in", ignore_errors=True)
    log.info("slice %s %s on %s/%s: ok=%s %.1fs", jid[:8], fname, e.NAME, meta.get("machine"), meta.get("ok"), meta["seconds"])
    return meta


@app.post("/inspect", dependencies=[Depends(auth)])
async def inspect(file: list[UploadFile] = File(...), what: str = Form("mesh")):
    from starlette.concurrency import run_in_threadpool
    if "orca" not in ENGINES:
        raise HTTPException(400, "inspection needs the OrcaSlicer engine")
    jid = uuid.uuid4().hex
    job = RESULTS / f"inspect-{jid}"
    job.mkdir(parents=True)
    try:
        models = _save_uploads(job, file if isinstance(file, list) else [file])
        return await run_in_threadpool(engine_orca.inspect, job, models, what)
    finally:
        shutil.rmtree(job, ignore_errors=True)


def _named(folder: Path, name: str) -> Path:
    """What is called exactly this in the folder. The name is only compared, never made into a path."""
    found = next((p for p in folder.iterdir() if p.name == name), None) if folder.is_dir() else None
    if not found:
        raise HTTPException(404)
    return found


@app.get("/results/{jid}", dependencies=[Depends(auth)])
def result_meta(jid: str):
    return json.loads(_named(_named(RESULTS, jid), "meta.json").read_text())


@app.get("/results/{jid}/{name}", dependencies=[Depends(auth)])
def result_file(jid: str, name: str):
    p = _named(_named(RESULTS, jid) / "out", name)
    return FileResponse(p, filename=p.name)


@app.delete("/results/{jid}", dependencies=[Depends(auth)])
def result_delete(jid: str):
    shutil.rmtree(_named(RESULTS, jid), ignore_errors=True)
    return {"ok": True}
