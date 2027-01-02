"""Models, images, files, products."""
import os
import re
import shutil
import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Query
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from sqlalchemy import select, or_, func
from sqlalchemy.orm import Session, selectinload

from ..auth import need, Principal
from ..config import settings
from ..db import get_db
from ..jobs import enqueue, event
from ..models import Model, Image, ModelFile, Product, Variant, BomFilament, BomPart, Category, Designer, Event, Job
from ..serialize import model_card, model_detail, image as ser_image, mfile, product as ser_product
from ..services import removal, licensing, availability, importer, order_make, shelf, shop
from ..services import images as imgsvc
from ..services.connections import is_connected

router = APIRouter(prefix="/api")


def load_model(db: Session, model_id: int) -> Model:
    m = db.execute(select(Model).where(Model.id == model_id).options(
        selectinload(Model.images), selectinload(Model.files), selectinload(Model.category),
        selectinload(Model.designer), selectinload(Model.product).selectinload(Product.variants),
        selectinload(Model.product).selectinload(Product.filaments),
        selectinload(Model.product).selectinload(Product.parts))).scalar()
    if not m:
        raise HTTPException(404, "model not found")
    return m


@router.get("/models")
def list_models(q: str = "", category: int | None = None, status: str | None = None, live: bool | None = None,
                favorite: bool | None = None, attention: str | None = None, sort: str = "recent", page: int = 1, per: int = Query(60, le=500),
                db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    stmt = select(Model).options(selectinload(Model.images), selectinload(Model.files),
                                 selectinload(Model.category), selectinload(Model.designer),
                                 selectinload(Model.product).selectinload(Product.variants),
                                 selectinload(Model.product).selectinload(Product.filaments),
                                 selectinload(Model.product).selectinload(Product.parts))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.outerjoin(Product).where(or_(Model.name.ilike(like), Model.code.ilike(like), Product.sku.ilike(like)))
    if category:
        stmt = stmt.where(Model.category_id == category)
    if status:
        stmt = stmt.where(Model.status == status)
    else:
        stmt = stmt.where(Model.status != "archived")
    if favorite is not None:
        stmt = stmt.where(Model.favorite.is_(favorite))
    if live is not None:
        stmt = stmt.join(Product, Product.model_id == Model.id) if not q else stmt
        stmt = stmt.where(Product.live.is_(live))
    if attention == "supplies":      # worked out from the stock, so before the pages are cut, not after
        stmt = stmt.where(Model.id.in_([p.model_id for p in availability.out_of_supplies(db)]))
    has_photo = select(Image.id).where(Image.model_id == Model.id, Image.role != "archive").exists()
    order = {"recent": Model.created_at.desc(), "name": Model.name.asc(), "code": Model.code.asc(),
             "published": Model.published_at.desc().nullslast()}.get(sort, Model.created_at.desc())
    total = db.execute(select(func.count()).select_from(stmt.order_by(None).subquery())).scalar()
    rows = db.execute(stmt.order_by(has_photo.desc(), order, Model.id.desc()).offset((page - 1) * per).limit(per)).scalars().unique().all()
    snap = availability.load_snapshot(db)
    out = []
    for m in rows:
        units = None
        if m.product:
            a = availability.product_availability(db, m.product, snap)
            units = a.get("units") if a.get("has_bom", True) else None
        card = model_card(m, units)
        out.append(card)
    return {"total": total, "page": page, "per": per, "items": out}


@router.get("/models/{model_id}")
def get_model(model_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    return _whole(db, load_model(db, model_id))


def _whole(db: Session, m: Model) -> dict:
    """Everything the model's page shows, for looking and after a change."""
    d = model_detail(m)
    if m.product:
        d["availability"] = availability.product_availability(db, m.product)
    d["events"] = [{"at": e.created_at.isoformat(), "level": e.level, "message": e.message, "actor": e.actor}
                   for e in db.execute(select(Event).where(Event.ref == f"model:{m.id}")
                                       .order_by(Event.id.desc()).limit(50)).scalars()]
    refs = [f"model:{m.id}", f"model:{m.id}:dam"]
    if m.product:           # and what was sent to each store, and going live there
        ref = f"product:{m.product.id}"
        refs += [ref, f"{ref}:live"] + [x for c in ("shopify", "etsy") for x in (f"{ref}:{c}", f"{ref}:{c}:live")]
    d["jobs"] = [{"id": j.id, "kind": j.kind, "state": j.state, "error": (j.error or "")[:400], "attempts": j.attempts,
                  "at": (j.finished_at or j.created_at).isoformat()}
                 for j in db.execute(select(Job).where(Job.ref.in_(refs)).order_by(Job.id.desc()).limit(15)).scalars()]
    return d


class ModelIn(BaseModel):
    code: str | None = None
    name: str | None = None
    category: str | None = None
    designer: str | None = None
    source: str | None = None
    source_url: str | None = None
    patreon_url: str | None = None
    summary: str | None = None
    description: str | None = None
    model_dims: str | None = None
    print_dims: str | None = None
    print_settings: dict | None = None
    tags: list[str] | None = None
    license_ok: bool | None = None
    license: str | None = None
    license_note: str | None = None
    credit_override: str | None = None
    designer_id: int | None = None
    status: str | None = None
    favorite: bool | None = None
    notes: str | None = None
    # optional product fields for one-shot creation
    sku: str | None = None
    price: float | None = None
    filament: str | None = None
    grams: float | None = None


@router.post("/models")
def create_model(body: ModelIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    o = body.model_dump(exclude_none=True)
    if not o.get("name"):
        raise HTTPException(400, "name is required")
    if o.get("code") and db.execute(select(Model).where(Model.code == o["code"])).scalar():
        raise HTTPException(409, "a model with that code exists")
    code = o.get("code") or importer.next_own_code(db)
    m = Model(code=code, name=o["name"], slug=importer.unique_slug(db, f"{code}-{o['name']}"),
              source=o.get("source", "own"), license_ok=o.get("license_ok", o.get("source", "own") == "own"))
    db.add(m)
    db.flush()
    importer.apply_fields(db, m, o)
    prod = importer.ensure_product(db, m, o.get("filament"), o.get("grams"))
    if o.get("sku"):
        prod.sku = o["sku"]
    if o.get("price") is not None:
        prod.price = o["price"]
    m.library_rel = importer.library_folder(m)
    event(db, f"model:{m.id}", "Created", actor=p.actor)
    db.commit()
    return model_detail(load_model(db, m.id))


@router.patch("/models/{model_id}")
def update_model(model_id: int, body: ModelIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    m = load_model(db, model_id)
    o = body.model_dump(exclude_unset=True)
    importer.apply_fields(db, m, {k: v for k, v in o.items() if v is not None})
    for k in ("favorite",):
        if k in o and o[k] is not None:
            setattr(m, k, o[k])
    for k in ("summary", "description", "notes", "category", "designer", "model_dims", "print_dims", "source_url",
              "patreon_url", "license_note"):        # sent and empty: cleared
        if k in o and o[k] is None:
            setattr(m, k, None)
    if "designer_id" in o and o["designer_id"] is None and not o.get("designer"):
        m.designer = None
    db.commit()
    if m.images and any(i.dam_ref for i in m.images):
        enqueue(db, "dam.refresh_metadata", ref=f"model:{m.id}:dammeta", payload={"model_id": m.id}, delay=10)
        db.commit()
    return _whole(db, load_model(db, m.id))


@router.delete("/models/{model_id}")
def archive_model(model_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    """Archive (hide, keep everything). Permanent delete is POST /models/{id}/purge."""
    m = load_model(db, model_id)
    try:
        removal.archive(db, m, p.actor)
    except ValueError as e:
        raise HTTPException(409, str(e))
    event(db, f"model:{m.id}", "Archived", actor=p.actor)
    db.commit()
    return {"ok": True, "status": m.status}


@router.post("/models/{model_id}/restore")
def restore_model(model_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    m = load_model(db, model_id)
    removal.restore(db, m)
    event(db, f"model:{m.id}", "Restored from archive", actor=p.actor)
    db.commit()
    return {"ok": True, "status": m.status}


@router.get("/models/{model_id}/delete-check")
def delete_check(model_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    m = load_model(db, model_id)
    p = m.product
    return {"blockers": removal.delete_blockers(db, m), "code": m.code,
            "will_remove": {"photos": len(m.images), "files": len(m.files), "woo_draft": bool(p and p.woo_product_id),
                            "dam_photos": sum(1 for i in m.images if i.dam_ref), "dam_collection": bool(m.dam_collection_ref),
                            "farm_files": sum(1 for f in m.files if shop.farm_ref(f)),
                            "store_listings": _store_listings(db, p),
                            "library_folder": m.library_rel,
                            "manyfold": bool(m.manyfold_model_id) and is_connected("manyfold")},
            "designer_folder": m.source == "deltaprints"}      # its original files stay where they are


def _store_listings(db: Session, p) -> list[str]:
    from ..models import StoreListing
    from ..services.stores import LABEL
    if not p:
        return []
    return [LABEL[r.channel] for r in db.execute(select(StoreListing).where(StoreListing.product_id == p.id,
                                                                            StoreListing.ext_id.is_not(None))).scalars()
            if r.channel in LABEL and r.channel != "woo"]


class PurgeIn(BaseModel):
    confirm: str


@router.post("/models/{model_id}/purge")
def purge_model(model_id: int, body: PurgeIn, db: Session = Depends(get_db), p: Principal = Depends(need("delete"))):
    m = load_model(db, model_id)
    if body.confirm.strip().upper() != m.code.upper():
        raise HTTPException(400, f"type the model code ({m.code}) to confirm")
    b = removal.delete_blockers(db, m)
    if b:
        raise HTTPException(409, "Can't delete: " + "; ".join(b))
    m.status = "archived"
    j = enqueue(db, "model.purge", ref=f"model:{m.id}:purge", payload={"model_id": m.id}, actor=p.actor, max_attempts=2)
    db.commit()
    return {"job": j.id}


class BulkModels(BaseModel):
    model_ids: list[int]
    action: str          # archive | restore | delete
    confirm: str | None = None


@router.post("/models/bulk")
def bulk_models(body: BulkModels, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    if body.action == "delete" and "delete" not in (p.get("perms") or []):
        raise HTTPException(403, "you don't have permission to permanently delete models")
    if body.action == "delete" and (body.confirm or "").strip().upper() != "DELETE":
        raise HTTPException(400, "type DELETE to confirm")
    done, refused = [], []
    for mid in body.model_ids:
        m = db.get(Model, mid)
        if not m:
            continue
        try:
            if body.action == "archive":
                removal.archive(db, m, p.actor)
                event(db, f"model:{m.id}", "Archived", actor=p.actor)
            elif body.action == "restore":
                removal.restore(db, m)
                event(db, f"model:{m.id}", "Restored from archive", actor=p.actor)
            elif body.action == "delete":
                b = removal.delete_blockers(db, m)
                if b:
                    raise ValueError("; ".join(b))
                m.status = "archived"
                enqueue(db, "model.purge", ref=f"model:{m.id}:purge", payload={"model_id": m.id}, actor=p.actor, max_attempts=2)
            else:
                raise HTTPException(400, "unknown action")
            done.append(m.code)
        except ValueError as e:
            refused.append({"code": m.code, "problem": str(e)})
    db.commit()
    return {"done": done, "refused": refused}


@router.get("/import-blocklist")
def get_blocklist(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    return removal.blocklist(db)


class UnblockIn(BaseModel):
    code: str | None = None
    makerworld_id: int | None = None


@router.post("/import-blocklist/remove")
def unblock(body: UnblockIn, db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    removal.unblock(db, body.code, body.makerworld_id)
    db.commit()
    return removal.blocklist(db)


# ---------- images ----------
@router.post("/models/{model_id}/images")
async def upload_images(model_id: int, files: list[UploadFile] = File(...), role: str = Form("gallery"),
                        db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    m = load_model(db, model_id)
    existing = {i.sha256: i for i in m.images}
    sort = max([i.sort for i in m.images] or [0])
    added, notes = [], []
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        for f in files:
            dst = Path(td) / Path(f.filename or "upload.jpg").name
            with open(dst, "wb") as out:
                shutil.copyfileobj(f.file, out)
            sort += 10
            img = importer.add_image(db, m, dst, role, sort, None, existing)
            if img:
                added.append(img.id)
            else:
                notes.append(f"{dst.name[:60]} was left out: it can't be read as a picture")
    if m.images and not any(i.role == "hero" for i in m.images):
        first = sorted(m.images, key=lambda i: i.sort)[0]
        first.role = "hero"
    event(db, f"model:{m.id}", f"Added {len(added)} image(s)", actor=p.actor)
    enqueue(db, "dam.sync_model", ref=f"model:{m.id}:dam", payload={"model_id": m.id}, delay=2)
    db.commit()
    return {"added": added, "notes": notes}


class ImageIn(BaseModel):
    role: str | None = None
    sort: int | None = None
    caption: str | None = None
    for_web: bool | None = None


@router.patch("/images/{image_id}")
def update_image(image_id: int, body: ImageIn, db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    img = db.get(Image, image_id)
    if not img:
        raise HTTPException(404)
    o = body.model_dump(exclude_none=True)
    if o.get("role") == "hero":
        for other in img.model.images:
            if other.role == "hero" and other.id != img.id:
                other.role = "gallery"
        img.sort = -1
    for k, v in o.items():
        setattr(img, k, v)
    if o.get("role") == "archive":
        img.for_web = False
    db.commit()
    return ser_image(img)


@router.post("/models/{model_id}/images/order")
def reorder_images(model_id: int, ids: list[int], db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    m = load_model(db, model_id)
    pos = {iid: n for n, iid in enumerate(ids)}
    for i in m.images:
        if i.id in pos:
            i.sort = pos[i.id] * 10
    db.commit()
    return {"ok": True}


@router.delete("/images/{image_id}")
def delete_image(image_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    img = db.get(Image, image_id)
    if not img:
        raise HTTPException(404)
    mid = img.model_id
    db.delete(img)
    event(db, f"model:{mid}", f"Removed image {img.filename} (DAM copy kept)", actor=p.actor)
    db.commit()
    return {"ok": True}


# ---------- files ----------
@router.post("/models/{model_id}/files")
async def upload_files(model_id: int, files: list[UploadFile] = File(...), db: Session = Depends(get_db),
                       p: Principal = Depends(need("write"))):
    """Add files to a model: a ZIP is unpacked, a photo goes to the photos, and notes says what was left out."""
    from ..sources.base import store_files
    from ..tasks import after_new_files
    m = load_model(db, model_id)
    pictures = len(m.images)
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        paths = []
        for n, f in enumerate(files):
            dst = Path(td) / f"{n:04d}" / (Path(f.filename or "").name or "model.stl")
            dst.parent.mkdir()
            with open(dst, "wb") as out:
                shutil.copyfileobj(f.file, out)
            paths.append(dst)
        new, notes = store_files(db, m, paths, td, say_existing=True, by_hand=True)
    added = [f.id for f in new]
    pictures = len(m.images) - pictures
    if m.images and not any(i.role == "hero" for i in m.images):
        min(m.images, key=lambda i: i.sort).role = "hero"
    m.library_rel = importer.library_folder(m)
    importer.copy_preview_images(m)
    if added:
        event(db, f"model:{m.id}", f"Added {len(added)} file(s)", actor=p.actor)
        after_new_files(db, m)
    if pictures:
        event(db, f"model:{m.id}", f"Added {pictures} image(s)", actor=p.actor)
        enqueue(db, "dam.sync_model", ref=f"model:{m.id}:dam", payload={"model_id": m.id}, delay=2)
    db.commit()
    return {"added": added, "photos": pictures, "notes": notes}


class FileIn(BaseModel):
    is_print_file: bool | None = None


@router.patch("/files/{file_id}")
def update_file(file_id: int, body: FileIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    f = db.get(ModelFile, file_id)
    if not f:
        raise HTTPException(404)
    if body.is_print_file is not None:
        if body.is_print_file and f.kind not in ("3mf_sliced", "gcode"):
            raise HTTPException(400, "The farm needs a sliced .3mf or .gcode file. Slice it and upload the result.")
        f.is_print_file = body.is_print_file
        if f.model.product and f.model.product.woo_product_id:
            enqueue(db, "farm.sync_product", ref=f"product:{f.model.product.id}",
                    payload={"product_id": f.model.product.id}, delay=2)
    db.commit()
    return mfile(f)


@router.delete("/files/{file_id}")
def delete_file(file_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    """Delete a file for good: library, farm, and every printer's slice that used it."""
    from ..services import slicing
    f = db.get(ModelFile, file_id)
    if not f:
        raise HTTPException(404)
    m = f.model
    out = slicing.delete_file(db, f)
    event(db, f"model:{m.id}", f"Deleted file {out['deleted']}" + (f" (used by {', '.join(out['printers'])})" if out["printers"] else ""),
          actor=p.actor)
    if out["was_production"] and m.product and m.product.woo_product_id:
        enqueue(db, "farm.sync_product", ref=f"product:{m.product.id}", payload={"product_id": m.product.id}, delay=2)
    enqueue(db, "manyfold.rescan", ref="manyfold:rescan", delay=30)
    db.commit()
    return out


@router.post("/files/{file_id}/replace")
async def replace_file(file_id: int, file: UploadFile = File(...), db: Session = Depends(get_db),
                       p: Principal = Depends(need("write"))):
    """Upload a new version of a file: it takes the old one's place (production, printers) and the old one goes."""
    from ..services import slicing
    old = db.get(ModelFile, file_id)
    if not old:
        raise HTTPException(404)
    m = old.model
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        dst = Path(td) / Path(file.filename or old.filename).name
        with open(dst, "wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
        sfx = dst.suffix.lower()
        parsed = importer.parse_3mf(str(dst), dst.name) if sfx == ".3mf" else (
            importer.parse_gcode_header(str(dst)) if sfx == ".gcode" else None)
        if slicing._in_use(db, m.id, old.id) and importer.kind_for(dst, parsed) not in slicing.SLICED_KINDS:
            raise HTTPException(400, f"{old.filename} is what a printer prints; replace it with a sliced .3mf or .gcode file")
        had = {f.sha256: f for f in m.files}
        fresh = imgsvc.sha256_file(dst) not in had
        new = importer.add_model_file(db, m, dst, had)
    try:
        out = slicing.replace_file(db, old, new, p.actor)
    except ValueError as e:
        if fresh and new.library_rel:
            (Path(settings().library_root) / new.library_rel).unlink(missing_ok=True)
        db.rollback()
        raise HTTPException(400, str(e))
    if fresh:                        # usually the old one's name, which is free now
        importer.take_name(m, new, dst.name)
        out["file"] = new.filename
    event(db, f"model:{m.id}", f"Replaced {out['replaced']} with {out['file']}", actor=p.actor)
    if out.get("bom_updated"):
        enqueue(db, "store.sync_stock", ref="stock:all", delay=5)
    from ..tasks import _after_approve
    _after_approve(db, m, out)
    if m.product and m.product.woo_product_id:
        enqueue(db, "farm.sync_product", ref=f"product:{m.product.id}", payload={"product_id": m.product.id}, delay=2)
    enqueue(db, "manyfold.rescan", ref="manyfold:rescan", delay=30)
    db.commit()
    return out


@router.get("/files/{file_id}/download")
def download_file(file_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    f = db.get(ModelFile, file_id)
    if not f or not f.library_rel:
        raise HTTPException(404)
    path = Path(settings().library_root) / f.library_rel
    if not path.exists():
        raise HTTPException(404, "file missing from library")
    return FileResponse(path, filename=f.filename)


# ---------- adjustable models (services/scad.py) ----------
class AdjustIn(BaseModel):
    values: dict = {}
    name: str | None = None


def _script(db: Session, file_id: int) -> ModelFile:
    from ..services import scad
    f = db.get(ModelFile, file_id)
    if not f or not scad.is_script(f):
        raise HTTPException(404, "This file is not an adjustable model.")
    return f


def _made(f: ModelFile, body: AdjustIn) -> tuple[bytes, dict]:
    from ..services import scad
    try:
        values = scad.clean(scad.read(f), body.values)
        return scad.make(f, values), values
    except scad.ScadError as e:
        raise HTTPException(422, f"{e}\n{e.detail}" if e.detail else str(e)) from e


@router.get("/files/{file_id}/adjust")
def adjustable(file_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    """What an OpenSCAD script lets a person change, and whether this hub can make it."""
    from ..services import scad
    f = _script(db, file_id)
    try:
        return {"file": f.filename, "params": scad.read(f), "ready": scad.ready(), "order_text": order_make.text_param(f)}
    except scad.ScadError as e:
        raise HTTPException(422, str(e)) from e


@router.post("/files/{file_id}/adjust/preview")
def adjust_preview(file_id: int, body: AdjustIn, db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    """The model with these values, as an STL. Nothing is kept."""
    return Response(_made(_script(db, file_id), body)[0], media_type="model/stl", headers={"Cache-Control": "no-store"})


@router.post("/files/{file_id}/adjust/letters")
def adjust_letters(file_id: int, body: AdjustIn, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    """What to say about letters the script's font doesn't have, for the texts in these values."""
    from ..services import scad
    try:
        return {"problem": scad.lacks(_script(db, file_id), body.values)}
    except scad.ScadError as e:
        raise HTTPException(422, str(e)) from e


class OrderTextIn(BaseModel):
    name: str | None = None            # one of the script's texts, or null for none


@router.put("/files/{file_id}/adjust/order-text")
def adjust_order_text(file_id: int, body: OrderTextIn, db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    """Which of the script's texts takes what a customer wrote on an order."""
    from ..services import scad
    f = _script(db, file_id)
    try:
        order_make.set_text_param(f, body.name)
    except scad.ScadError as e:
        raise HTTPException(422, str(e)) from e
    db.commit()
    return {"order_text": order_make.text_param(f)}


@router.post("/files/{file_id}/adjust")
def adjust_keep(file_id: int, body: AdjustIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    """The model with these values, kept as a new STL of the same model."""
    mf, new = keep_adjusted(db, _script(db, file_id), body, p.actor)
    if not new and (mf.settings or {}).get("for_order"):      # made for one order before, and one of the model's own now
        mf.settings = {k: v for k, v in mf.settings.items() if k != "for_order"}
    db.commit()
    return {"file": mfile(mf), "new": new}


def keep_adjusted(db: Session, f: ModelFile, body: AdjustIn, actor: str | None) -> tuple[ModelFile, bool]:
    """The STL among the model's files, and whether it is new there."""
    from ..services import geometry
    m, (data, values) = f.model, _made(f, body)
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", body.name or "")
    stem = " ".join(re.sub(r"\.stl$", "", stem.strip(), flags=re.I).split()).strip(". ").encode()[:180].decode("utf-8", "ignore") or f"{Path(f.filename).stem} adjusted"
    taken, name, n = {x.filename.lower() for x in m.files}, f"{stem}.stl", 2
    existing = {x.sha256: x for x in m.files}
    while name.lower() in taken:
        name, n = f"{stem} {n}.stl", n + 1
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        at = os.path.normpath(os.path.join(td, name))
        if not at.startswith(td + os.sep):
            raise HTTPException(400, "Pick another name.")
        dst = Path(at)
        dst.write_bytes(data)
        same = existing.get(imgsvc.sha256_file(dst))
        if same:
            return same, False
        size = geometry.measure(dst)
        mf = importer.add_model_file(db, m, dst, existing)
    mf.settings = {"adjusted": {"from": f.id, "values": values}, **({"geometry": size} if size and not size.get("error") else {})}
    event(db, f"model:{m.id}", f"Made {name} from {f.filename}", actor=actor)
    enqueue(db, "manyfold.rescan", ref="manyfold:rescan", delay=30)
    db.flush()
    return mf, True


# ---------- products ----------
class ProductIn(BaseModel):
    sku: str | None = None
    title: str | None = None
    price: float | None = None
    sale_price: float | None = None
    short_description: str | None = None
    description: str | None = None
    weight_g: float | None = None
    dims_cm: str | None = None
    color_mode: str | None = None
    target_buffer: int | None = None
    stock_cap: int | None = None
    personalized: bool | None = None


@router.patch("/products/{product_id}")
def update_product(product_id: int, body: ProductIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    o = body.model_dump(exclude_unset=True)
    if "sku" in o and o["sku"] and o["sku"] != prod.sku:
        if db.execute(select(Product).where(Product.sku == o["sku"])).scalar():
            raise HTTPException(409, "SKU already used")
    for k, v in o.items():
        setattr(prod, k, v)
    db.commit()
    return ser_product(prod)


class ShelfRow(BaseModel):
    variant_id: int | None = None
    count: int | None = None
    minimum: int | None = None


class ShelfIn(BaseModel):
    rows: list[ShelfRow]


@router.get("/products/{product_id}/shelf")
def get_shelf(product_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    """Finished pieces of a product, by color: how many there are, the lowest stock, and how many are in the queue."""
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    return shelf.view(db, prod)


@router.put("/products/{product_id}/shelf")
def put_shelf(product_id: int, body: ShelfIn, db: Session = Depends(get_db), p: Principal = Depends(need("inventory"))):
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    if any(r.minimum for r in body.rows) and "farm_queue" not in (p.get("perms") or []):
        raise HTTPException(403, "a lowest stock adds jobs to the print queue: that takes the permission to send work to the print farm")
    try:
        out = shelf.save(db, prod, [r.model_dump() for r in body.rows], p.actor)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    db.commit()
    return out


class VariantIn(BaseModel):
    id: int | None = None
    sku: str | None = None
    color_name: str
    color_hex: str | None = None
    material: str | None = None
    spoolman_filament_id: int | None = None
    price: float | None = None
    active: bool = True
    image_id: int | None = None


@router.put("/products/{product_id}/variants")
def put_variants(product_id: int, items: list[VariantIn], db: Session = Depends(get_db),
                 p: Principal = Depends(need("write"))):
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    keep = []
    for n, it in enumerate(items):
        v = next((x for x in prod.variants if it.id and x.id == it.id), None) or \
            next((x for x in prod.variants if x.color_name.lower() == it.color_name.lower()), None)
        if not v:
            v = Variant(product_id=prod.id, color_name=it.color_name, sku="")
            prod.variants.append(v)
        from slugify import slugify
        v.sku = it.sku or v.sku or f"{prod.sku}-{slugify(it.color_name).upper()[:12]}"
        for k in ("color_name", "color_hex", "material", "spoolman_filament_id", "price", "active", "image_id"):
            setattr(v, k, getattr(it, k))
        v.sort = n
        keep.append(v)
    for v in list(prod.variants):
        if v not in keep:
            prod.variants.remove(v)
    if items and prod.color_mode != "options":
        prod.color_mode = "options"
        if prod.filaments and not any(f.follows_variant for f in prod.filaments):
            prod.filaments[0].follows_variant = True
    elif not items and prod.color_mode == "options":        # sold in one fixed color again
        prod.color_mode = "single"
        for f in prod.filaments:
            f.follows_variant = False
    db.commit()
    return ser_product(prod)


class FilamentLine(BaseModel):
    slot: int = 1
    label: str | None = None
    follows_variant: bool = False
    material: str = "PLA"
    color_name: str | None = None
    color_hex: str | None = None
    spoolman_filament_id: int | None = None
    grams: float = 0
    waste_pct: float = 5


class PartLine(BaseModel):
    inventree_part_id: int
    name: str
    qty: float = 1
    variant_id: int | None = None
    note: str | None = None


class BomIn(BaseModel):
    filaments: list[FilamentLine] = []
    parts: list[PartLine] = []


@router.put("/products/{product_id}/bom")
def put_bom(product_id: int, body: BomIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    prod.filaments.clear()
    prod.parts.clear()
    db.flush()
    for f in body.filaments:
        prod.filaments.append(BomFilament(**f.model_dump()))
    for x in body.parts:
        prod.parts.append(BomPart(**x.model_dump()))
    event(db, f"model:{prod.model_id}", "Updated bill of materials", actor=p.actor)
    enqueue(db, "store.sync_stock", ref="stock:all", delay=2)
    db.commit()
    return {"product": ser_product(prod), "availability": availability.product_availability(db, prod)}


@router.post("/products/{product_id}/push")
def push(product_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("store"))):
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    probs = licensing.sale_problems(prod.model)
    if probs:
        raise HTTPException(400, "Can't push to the store: " + "; ".join(probs))
    from ..services import stores
    chans = stores.queue_push(db, prod, p.actor)
    if not chans:
        raise HTTPException(400, "No store is connected for this product (Admin, Connections)")
    db.commit()
    return {"stores": chans}


class LiveIn(BaseModel):
    live: bool


@router.post("/products/{product_id}/live")
def go_live(product_id: int, body: LiveIn, db: Session = Depends(get_db), p: Principal = Depends(need("store"))):
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    if body.live:
        from ..services.shop import validate_for_push
        problems = validate_for_push(prod, True, switching_live=not prod.live)
        if problems:
            raise HTTPException(400, "Can't go live: " + "; ".join(problems))
    from ..services import stores
    chans = stores.queue_live(db, prod, body.live, p.actor)
    if not chans:
        raise HTTPException(400, "No store is connected for this product (Admin, Connections)")
    db.commit()
    return {"stores": chans}


class BulkLive(BaseModel):
    model_ids: list[int]
    live: bool


@router.post("/products/bulk-live")
def bulk_live(body: BulkLive, db: Session = Depends(get_db), p: Principal = Depends(need("store"))):
    from ..services.shop import validate_for_push
    queued, refused = [], []
    for mid in body.model_ids:
        m = db.get(Model, mid)
        if not m or not m.product:
            continue
        problems = validate_for_push(m.product, body.live, switching_live=not m.product.live) if body.live else []
        if problems:
            refused.append({"model_id": mid, "code": m.code, "problems": problems})
            continue
        from ..services import stores
        stores.queue_live(db, m.product, body.live, p.actor)
        queued.append(mid)
    db.commit()
    return {"queued": queued, "refused": refused}


@router.post("/products/bulk-push")
def bulk_push(body: BulkLive, db: Session = Depends(get_db), p: Principal = Depends(need("store"))):
    n = 0
    for mid in body.model_ids:
        m = db.get(Model, mid)
        if m and m.product and not licensing.sale_problems(m):
            from ..services import stores
            if stores.queue_push(db, m.product, p.actor):
                n += 1
    db.commit()
    return {"queued": n}


class StoreChoice(BaseModel):
    enabled: bool = True
    options: dict | None = None      # Etsy: taxonomy_id, shipping_profile_id, return_policy_id, readiness_state_id, ...


@router.put("/products/{product_id}/stores/{channel}")
def product_store(product_id: int, channel: str, body: StoreChoice, db: Session = Depends(get_db),
                  p: Principal = Depends(need("store"))):
    """Sell the product on a store or not, and per-product overrides of that store's listing defaults."""
    from ..services import stores
    prod = db.get(Product, product_id)
    if not prod:
        raise HTTPException(404)
    if channel not in stores.ALL:
        raise HTTPException(400, f"stores are {', '.join(stores.ALL)}")
    row = stores.listing(db, prod, channel, create=True)
    was = row.enabled
    row.enabled = body.enabled
    if body.options is not None:
        allowed = {"taxonomy_id", "shipping_profile_id", "return_policy_id", "readiness_state_id", "who_made", "when_made"}
        row.options = {k: v for k, v in body.options.items() if k in allowed and v not in (None, "")}
    if was and not body.enabled:
        # off this store only: the product stays live on the others
        if channel == "woo" and prod.woo_product_id:
            enqueue(db, "woo.set_live", ref=f"product:{prod.id}:live",
                    payload={"product_id": prod.id, "live": False, "this_store_only": True}, actor=p.actor, dedupe=False)
        elif channel != "woo" and row.ext_id:
            enqueue(db, "stores.set_live", ref=f"product:{prod.id}:{channel}:live",
                    payload={"product_id": prod.id, "channel": channel, "live": False, "this_store_only": True},
                    actor=p.actor, dedupe=False)
    event(db, f"model:{prod.model_id}", f"{'Sells' if body.enabled else 'Does not sell'} on {stores.LABEL[channel]}",
          actor=p.actor)
    db.commit()
    return {"stores": stores.listing_view(db, prod)}


@router.get("/categories")
def categories(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    rows = db.execute(select(Category, func.count(Model.id)).outerjoin(Model, Model.category_id == Category.id)
                      .where(or_(Model.status != "archived", Model.id.is_(None)))
                      .group_by(Category.id).order_by(Category.sort, Category.name)).all()
    return [{"id": c.id, "name": c.name, "count": n} for c, n in rows]


@router.get("/designers")
def designers(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    return [{"id": d.id, "name": d.name, "url": d.url} for d in db.execute(select(Designer).order_by(Designer.name)).scalars()]


@router.post("/models/{model_id}/estimate-filament")
def estimate_filament(model_id: int, overwrite: bool = False, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    m = load_model(db, model_id)
    j = enqueue(db, "model.estimate_filament", ref=f"model:{m.id}:estimate", payload={"model_id": m.id, "overwrite": overwrite},
                actor=p.actor)
    db.commit()
    return {"job": j.id}
