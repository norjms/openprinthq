"""The farm's files beside the models (docs/files.md): which of them belong to a model, adding one, and turning loose
files into a model.

The files live in the farm's library and stay there: a model made from one gets its own copy in the hub's library and
remembers the farm's id, so printing it uploads nothing again."""
import shutil
import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import Principal, need
from ..clients import farm as farm_client
from ..clients.base import ApiError
from ..clients.openprinthq_api import API
from ..config import settings
from ..db import get_db
from ..jobs import enqueue, event
from ..models import FarmJob, Model, ModelFile, Quote
from ..services import importer, licensing, shop
from ..services.connections import NotConnected
from ..sources.base import MODEL_EXT, duplicate_files, store_files

router = APIRouter()
UPLOAD_EXT = (".3mf", ".stl", ".obj", ".gcode", ".bgcode", ".gco", ".g")
MAX_UPLOAD = 800 * 1024 * 1024


def _known(db: Session) -> dict[str, dict]:
    """The farm's files that belong to something: {farm file id: the model or the quote}."""
    out = {str(r): {"quote": n} for r, n in db.execute(select(Quote.farm_file_ref, Quote.id)
                                                       .where(Quote.farm_file_ref.is_not(None))).all()}
    cols = (Model.id, Model.code, Model.name)
    for q in (select(FarmJob.file_ref, *cols).join(Model, Model.id == FarmJob.model_id).where(FarmJob.file_ref.is_not(None)),
              select(ModelFile.farm_file_ref, *cols).join(Model, Model.id == ModelFile.model_id)
              .where(ModelFile.farm_file_ref.is_not(None), ModelFile.farm_kind == shop.FARM)):
        for ref, mid, code, name in db.execute(q).all():
            out[str(ref)] = {"model_id": mid, "code": code, "name": name}
    return out


def _listed() -> dict[str, dict]:
    try:
        return {str(f.get("id")): f for f in farm_client().e("GET", "/library/files?include_root=false", retries=1) or []}
    except NotConnected as e:
        raise HTTPException(409, str(e) or "the farm is not connected")
    except ApiError as e:
        raise HTTPException(502, f"The farm: {e.message}")


@router.get("/api/farm/files")
def files(db: Session = Depends(get_db), p: Principal = Depends(need("read"))):
    """Which of the farm's files belong to a model, and how many don't. loose is null when the farm doesn't answer."""
    known = _known(db)
    try:
        listed = _listed()
    except HTTPException:
        return {"loose": None, "in_models": {}, "may": _may(p)}
    return {"loose": sum(i not in known for i in listed), "in_models": {i: known[i] for i in listed if i in known}, "may": _may(p)}


def _may(p: Principal) -> dict:
    return {"make_model": "models" in (p.get("perms") or []), "upload": "farm_queue" in (p.get("perms") or [])}


@router.post("/api/farm/files")
def upload(file: UploadFile = File(...), _: Principal = Depends(need("farm_queue"))):
    """Put a file in the farm's library, as its Files page does."""
    name = Path((file.filename or "").replace("\\", "/")).name
    if not name.lower().endswith(UPLOAD_EXT):
        raise HTTPException(400, "Use a 3MF, STL, OBJ or G-code file")
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        dst = Path(td) / "file"
        with open(dst, "wb") as out:
            shutil.copyfileobj(file.file, out)
        if dst.stat().st_size > MAX_UPLOAD:
            raise HTTPException(413, "That file is over 800 MB")
        try:
            r = farm_client().upload_file(str(dst), name)
        except NotConnected as e:
            raise HTTPException(409, str(e) or "the farm is not connected")
        except ApiError as e:
            raise HTTPException(502, f"The farm: {e.message}")
    return {"id": r["uuid"], "filename": r.get("filename") or name}


class MakeIn(BaseModel):
    file_ids: list[int] = Field(min_length=1, max_length=50)
    name: str | None = Field(default=None, max_length=300)


def _download(fid: str, dst: Path) -> None:
    c = farm_client()
    with c.client.stream("GET", f"{API}/library/files/{int(fid)}/download") as r:
        if r.status_code >= 400:
            raise ApiError("farm", r.status_code, "the farm did not send the file")
        with open(dst, "wb") as out:
            for chunk in r.iter_bytes(1 << 20):
                out.write(chunk)


def _picture(fid: str) -> bytes | None:
    try:
        r = farm_client().request("GET", f"{API}/library/files/{int(fid)}/thumbnail", retries=1, expect_json=False)
    except ApiError:
        return None
    return r.content if (r.headers.get("content-type") or "").startswith("image/") else None


def _title(name: str) -> str:
    low = name.lower()
    ext = next((x for x in (".gcode.3mf", *MODEL_EXT) if low.endswith(x)), "")
    return " ".join((name[:-len(ext)] if ext else name).replace("_", " ").replace("+", " ").split())[:300] or "New model"


@router.post("/api/farm/files/make-model")
def make_model(body: MakeIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    """One model from one or more loose files. Its license starts as unknown, so nothing is sold before someone says
    whose design it is."""
    ids = list(dict.fromkeys(str(i) for i in body.file_ids))
    known, listed = _known(db), _listed()
    for i in ids:
        if i not in listed:
            raise HTTPException(404, "That file is not in the farm any more")
        if i in known:
            k = known[i]
            raise HTTPException(409, f"{listed[i].get('filename')} already belongs to " + (f"{k['code']} {k['name']}" if "code" in k else f"quote {k['quote']}"))
    name = (body.name or "").strip() or _title(listed[ids[0]].get("filename") or "")
    code = importer.next_own_code(db)
    m = Model(code=code, name=name, slug=importer.unique_slug(db, f"{code}-{name}"), source="own", status="draft")
    licensing.apply(m, "UNKNOWN")
    db.add(m)
    db.flush()
    notes, shas = [], []
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        for n, i in enumerate(ids):
            fp = Path(td) / str(n) / (Path(listed[i].get("filename") or "model.3mf").name)
            fp.parent.mkdir()
            try:
                _download(i, fp)
            except ApiError as e:
                db.rollback()
                raise HTTPException(502, f"{fp.name}: {e.message}")
            added, said = store_files(db, m, [fp], td)
            notes += said
            shas += [f.sha256 for f in added]
            if len(added) == 1:
                shop.set_farm_ref(added[0], i)
        if not m.files:
            db.rollback()
            raise HTTPException(400, "; ".join(notes) or "No model file in there")
        for i in ids:
            data = _picture(i)
            if data:
                pic = Path(td) / f"farm-picture-{i}.png"
                pic.write_bytes(data)
                importer.add_image(db, m, pic, "gallery", 10 * (len(m.images) + 1), None, {x.sha256: x for x in m.images})
        if m.images and not any(x.role == "hero" for x in m.images):
            m.images[0].role = "hero"
    notes += [f"{d['filename'][:60]} is also in {d['code']}" for d in duplicate_files(db, m, shas)]
    m.library_rel = importer.library_folder(m)
    importer.copy_preview_images(m)
    grams = sum((x.get("grams") or 0) for f in m.files for x in (f.filament or [])) or None
    importer.ensure_product(db, m, None, grams)
    event(db, f"model:{m.id}", f"Made from {len(m.files)} loose file(s) of the farm", actor=p.actor)
    enqueue(db, "manyfold.rescan", ref="manyfold:rescan", delay=30)
    db.commit()
    return {"model_id": m.id, "code": m.code, "name": m.name, "files": len(m.files), "notes": notes}
