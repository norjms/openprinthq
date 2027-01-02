"""Model sites (search, preview, import), license records, designers."""
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from ..auth import need, Principal
from ..clients.base import ApiError
from ..config import settings
from ..db import get_db
from ..jobs import enqueue, event
from ..models import Model, Designer, LicenseEvidence, Setting
from ..services import licensing
from ..kv import setting, setting_row, set_setting  # noqa: F401

router = APIRouter(prefix="/api")


# ---------- the MakerWorld sign-in from before the hub stopped reading that site: only to see and remove it ----------
@router.get("/makerworld/status")
def mw_status(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    row = setting_row(db, "mw_auth")
    v = row.value if row and row.value else {}
    return {"connected": bool(v.get("access_token")), "account": v.get("account"), "name": v.get("name"),
            "connected_at": v.get("connected_at")}


@router.delete("/makerworld/login")
def mw_logout(db: Session = Depends(get_db), _: Principal = Depends(need("admin"))):
    row = setting_row(db, "mw_auth")
    if row:
        db.delete(row)
        db.commit()
    return {"ok": True}


def _allowed(items: list[dict], licenses: str) -> list[dict]:
    """A last look at what a site answered: nothing that can't be sold among those that can, and the other way round."""
    if licenses not in ("sellable", "personal"):
        return items
    return [i for i in items if bool(i["sellable"]) == (licenses == "sellable")]


# ---------- import language and categories ----------
class ImportLanguageIn(BaseModel):
    translate: bool = True
    connection: str = "order"       # an AI connection kind (ai_ollama, ai_gemini, ...) or "order"


@router.get("/sources/plan")
def sources_plan(url: str, db: Session = Depends(get_db), p: Principal = Depends(need("read"))):
    """The import plan (text not in English, suggested category, categories), as the phone gets it."""
    from .mobile_control import sources_plan as plan
    return plan(url, db, p)


@router.get("/import-language")
def import_language_get(db: Session = Depends(get_db), p: Principal = Depends(need("read"))):
    from ..services import import_language as il, vision
    return {**il.options(db), "connections": vision.order(db)}


@router.put("/import-language")
def import_language_put(body: ImportLanguageIn, db: Session = Depends(get_db), p: Principal = Depends(need("settings"))):
    from ..services import import_language as il
    out = il.save_options(db, body.translate, body.connection)
    db.commit()
    return out


# ---------- license ----------
class LicenseIn(BaseModel):
    code: str
    note: str | None = None
    credit_override: str | None = None


@router.put("/models/{model_id}/license")
def set_license(model_id: int, body: LicenseIn, db: Session = Depends(get_db), p: Principal = Depends(need("licenses"))):
    m = db.get(Model, model_id)
    if not m:
        raise HTTPException(404)
    if body.code not in licensing.LICENSES:
        raise HTTPException(400, "unknown license code")
    old = m.license_code
    licensing.apply(m, body.code)
    m.license_note = body.note if body.note is not None else m.license_note
    m.credit_override = (body.credit_override or None) if body.credit_override is not None else m.credit_override
    if old != body.code:
        db.add(LicenseEvidence(model_id=m.id, kind="note", license_code=body.code, source_url=m.source_url,
                               note=f"License set to {licensing.info(body.code)['label']} by {p.actor}"
                                    + (f" (was {old})" if old else "") + (f": {body.note}" if body.note else "")))
        event(db, f"model:{m.id}", f"License set to {licensing.info(body.code)['label']}", actor=p.actor)
    db.commit()
    return {"license": licensing.info(m.license_code), "credit_line": licensing.credit_line(m),
            "problems": licensing.sale_problems(m)}


@router.get("/models/{model_id}/evidence")
def evidence(model_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    rows = db.execute(select(LicenseEvidence).where(LicenseEvidence.model_id == model_id)
                      .order_by(LicenseEvidence.captured_at.desc())).scalars()
    out = []
    for r in rows:
        files = {k: f"/api/evidence/{r.id}/{k}" for k, v in (("pdf", r.pdf_rel), ("json", r.json_rel), ("html", r.html_rel)) if v}
        out.append({"id": r.id, "kind": r.kind, "license": licensing.info(r.license_code)["label"],
                    "license_code": r.license_code, "license_raw": r.license_raw, "note": r.note,
                    "wayback_url": r.wayback_url, "sha256": r.sha256, "captured_at": r.captured_at.isoformat(),
                    "files": files})
    return out


@router.post("/models/{model_id}/evidence")
async def upload_evidence(model_id: int, file: UploadFile = File(...), note: str = Form(""),
                          code: str = Form(""), db: Session = Depends(get_db), p: Principal = Depends(need("licenses"))):
    m = db.get(Model, model_id)
    if not m:
        raise HTTPException(404)
    data = await file.read()
    if len(data) > 50 * 1024 * 1024:
        raise HTTPException(413, "file too large")
    r = licensing.add_uploaded(db, m, file.filename or "evidence.pdf", data, note or None, code or None)
    event(db, f"model:{m.id}", f"License document added: {file.filename}", actor=p.actor)
    db.commit()
    return {"id": r.id}


@router.post("/models/{model_id}/evidence/snapshot")
def snapshot(model_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("licenses"))):
    m = db.get(Model, model_id)
    if m and m.source_platform in srcs.BY_HAND:
        raise HTTPException(400, f"the hub doesn't read {srcs.PLATFORM_LABEL[m.source_platform]}, because its terms ask that "
                                 "only people do. Save the model's page as a PDF and upload it here instead")
    if not m or m.source_platform not in ("thingiverse", "creality", "web"):
        raise HTTPException(400, "only models imported from a model site can be snapshotted automatically; upload a PDF instead")
    j = enqueue(db, "license.snapshot", ref=f"model:{m.id}:license", payload={"model_id": m.id}, actor=p.actor)
    db.commit()
    return {"job": j.id}


@router.get("/evidence/{ev_id}/{kind}")
def evidence_file(ev_id: int, kind: str, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    r = db.get(LicenseEvidence, ev_id)
    rel = {"pdf": r.pdf_rel, "json": r.json_rel, "html": r.html_rel}.get(kind) if r else None
    if not rel:
        raise HTTPException(404)
    path = Path(settings().data_dir) / rel
    media = {"pdf": None, "json": "application/json", "html": "text/plain"}[kind]
    return FileResponse(path, filename=path.name, media_type=media)


# ---------- designers ----------
@router.get("/designers/full")
def designers_full(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    from ..serialize import designer
    counts = dict(db.execute(select(Model.designer_id, func.count(Model.id)).group_by(Model.designer_id)).all())
    return [{**designer(d), "models": counts.get(d.id, 0)} for d in db.execute(select(Designer).order_by(Designer.name)).scalars()]


class DesignerIn(BaseModel):
    name: str | None = None
    url: str | None = None
    handle: str | None = None
    platform: str | None = None
    credit_template: str | None = None
    always_credit: bool | None = None
    notes: str | None = None
    license_note: str | None = None


@router.post("/designers")
def create_designer(body: DesignerIn, db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    from slugify import slugify
    from ..serialize import designer
    if not body.name:
        raise HTTPException(400, "name required")
    if db.execute(select(Designer).where(Designer.name == body.name)).scalar():
        raise HTTPException(409, "designer exists")
    d = Designer(slug=slugify(body.name), **{k: v for k, v in body.model_dump().items() if v is not None})
    db.add(d)
    db.commit()
    return designer(d)


@router.patch("/designers/{designer_id}")
def update_designer(designer_id: int, body: DesignerIn, db: Session = Depends(get_db), _: Principal = Depends(need("write"))):
    from ..serialize import designer
    d = db.get(Designer, designer_id)
    if not d:
        raise HTTPException(404)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(d, k, v)
    db.commit()
    return designer(d)


# ---------- all model sites ----------
from .. import sources as srcs  # noqa: E402
from ..sources.base import save_account  # noqa: E402


@router.get("/sources/status")
def sources_status(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    return srcs.status(db)


class SourceLoginIn(BaseModel):
    token: str | None = None
    email: str | None = None
    password: str | None = None


@router.post("/sources/{platform}/login")
def source_login(platform: str, body: SourceLoginIn, db: Session = Depends(get_db), _: Principal = Depends(need("admin"))):
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        if platform == "thingiverse":
            tok = (body.token or "").strip()
            if not tok:
                raise HTTPException(400, "paste the App Token")
            srcs.thingiverse.Client(tok).get("/things/763622")      # any public thing proves the token works
            save_account(db, "thingiverse_auth", {"token": tok, "account": "App Token", "connected_at": now})
            return {"status": "connected"}
        if platform == "cults3d":
            user, tok = (body.email or "").strip(), (body.token or "").strip()
            if not (user and tok):
                raise HTTPException(400, "your Cults3D user name (nick) and an API key from cults3d.com/en/api/keys")
            r = srcs.cults3d.HTTP.post(srcs.cults3d.GQL, json={"query": "{ __typename }"}, auth=(user, tok))   # 401 when the key is wrong
            if r.get("errors"):
                raise HTTPException(400, "Cults3D: " + "; ".join(e.get("message", "") for e in r["errors"])[:200])
            save_account(db, "cults3d_auth", {"username": user, "token": tok, "account": user, "connected_at": now})
            return {"status": "connected", "name": user}
        if platform == "creality":
            if not (body.email and body.password):
                raise HTTPException(400, "email and password required")
            a = srcs.creality.login(body.email.strip(), body.password)
            save_account(db, "creality_auth", {**a, "connected_at": now})
            return {"status": "connected", "name": a.get("name")}
    except ApiError as e:
        raise HTTPException(400, f"{srcs.PLATFORM_LABEL.get(platform, platform)}: {e.message}")
    raise HTTPException(404, "that site needs no account here")


@router.delete("/sources/{platform}/login")
def source_logout(platform: str, db: Session = Depends(get_db), _: Principal = Depends(need("admin"))):
    key = srcs.ACCOUNT_KEY.get(platform)
    row = setting_row(db, key) if key else None
    if row:
        db.delete(row)
        db.commit()
    return {"ok": True}


def _norm_hit(platform: str, h: dict, imported: dict) -> dict:
    code = licensing.normalize(h.get("license_raw"), platform)
    li = licensing.info(code)
    return {**h, "platform": platform, "license": code, "license_label": li["label"], "sellable": li["sell"],
            "imported_model_id": imported.get(str(h["id"])), "ip_flags": h.get("ip_flags") or licensing.ip_flags(h.get("title"))}


@router.get("/sources/search")
def sources_search(platform: str = "thingiverse", q: str = "", licenses: str = "sellable", sort: str = "downloads",
                   offset: int = 0, limit: int = 40, db: Session = Depends(get_db), p: Principal = Depends(need("read"))):
    """licenses: "sellable" (the default), "any", "personal" (those that don't allow selling) or codes, comma apart."""
    if platform in srcs.SEARCH_PAGE:     # nothing to show: the person searches there (older phone apps still ask here)
        from urllib.parse import quote
        label = srcs.PLATFORM_LABEL[platform]
        return {"total": 0, "offset": 0, "next_offset": 0, "items": [], "by_hand": True,
                "open_url": srcs.SEARCH_PAGE[platform] + quote(q),
                "note": f"Search on {label} itself: its terms ask that only people read it, so the hub doesn't."}
    lics = licensing.wanted(licenses)
    try:
        r = srcs.search(db, platform, q, lics, sort, offset, min(limit, 40))
    except ApiError as e:
        raise HTTPException(502 if e.status != 401 and platform not in srcs.BY_HAND else 400,
                            f"{srcs.PLATFORM_LABEL.get(platform, platform)}: {e.message}")
    except ValueError:
        raise HTTPException(400, "unknown platform")
    ids = [str(h["id"]) for h in r["items"]]
    imported = dict(db.execute(select(Model.source_ext_id, Model.id).where(Model.source_platform == platform,
                                                                            Model.source_ext_id.in_(ids))).all()) if ids else {}
    items = _allowed([_norm_hit(platform, h, imported) for h in r["items"]], licenses)
    return {"total": r.get("total"), "offset": offset, "next_offset": r.get("next_offset", offset + limit), "items": items}


@router.get("/sources/preview")
def sources_preview(url: str, db: Session = Depends(get_db), p: Principal = Depends(need("read"))):
    try:
        platform, _ = srcs.detect(url)
    except ValueError as e:
        raise HTTPException(400, str(e))
    try:
        return srcs.preview(db, url)
    except ApiError as e:
        raise HTTPException(502 if e.status not in (400, 401, 404) else 400,
                            f"{srcs.PLATFORM_LABEL[platform]}: {e.message}")


class SourceImportIn(BaseModel):
    url: str
    profile_id: str | None = None
    download_files: bool = True
    category: str | None = None
    overrides: dict | None = None          # English name, summary, description, tags (from the phone)


@router.post("/sources/import")
def sources_import(body: SourceImportIn, db: Session = Depends(get_db), p: Principal = Depends(need("write"))):
    try:
        platform, ext_id = srcs.detect(body.url)
    except ValueError as e:
        raise HTTPException(400, str(e))
    j = enqueue(db, "source.import", ref=f"{platform}:{ext_id}",
                payload={"platform": platform, "id": ext_id, "url": body.url.strip(), "profile_id": body.profile_id,
                         "download_files": body.download_files, "category": body.category, "overrides": body.overrides},
                actor=p.actor, max_attempts=4)
    db.commit()
    return {"job": j.id, "platform": platform, "id": ext_id}


# ---------- commercial licenses you hold (memberships, purchases, permissions) ----------
from datetime import date as _date  # noqa: E402
from ..models import LicenseGrant, Product  # noqa: E402


def grant_dict(g: LicenseGrant) -> dict:
    st = licensing.grant_status(g)
    return {"id": g.id, "designer_id": g.designer_id, "designer": g.designer.name if g.designer else None,
            "name": g.name, "kind": g.kind, "starts_on": g.starts_on.isoformat() if g.starts_on else None,
            "expires_on": g.expires_on.isoformat() if g.expires_on else None, "auto_renews": g.auto_renews,
            "renew_url": g.renew_url, "covers_all": g.covers_all, "model_codes": g.model_codes or [],
            "sales_need_active": g.sales_need_active, "terms": g.terms, "state": st["state"], "days_left": st["days_left"],
            "price": g.price, "price_per": g.price_per,
            "document": f"/api/grants/{g.id}/document" if g.doc_rel else None}


@router.get("/licenses")
def licenses_overview(db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    """Designers you sell under a commercial license, with their grants and how many models depend on them."""
    rows = db.execute(select(Model.designer_id, func.count(Model.id),
                             func.count(Model.id).filter(Product.live.is_(True)))
                      .outerjoin(Product, Product.model_id == Model.id)
                      .where(Model.license_code == "COMMERCIAL", Model.status != "archived")
                      .group_by(Model.designer_id)).all()
    counts = {r[0]: {"models": r[1], "live": r[2]} for r in rows}
    out = []
    ids = set(counts) | {g.designer_id for g in db.execute(select(LicenseGrant)).scalars()}
    for d in db.execute(select(Designer).where(Designer.id.in_([i for i in ids if i]))).scalars():
        gs = [grant_dict(g) for g in d.grants]
        active = [g for g in gs if g["state"] in ("active", "expiring")]
        out.append({"designer_id": d.id, "designer": d.name, "url": d.url, **counts.get(d.id, {"models": 0, "live": 0}),
                    "grants": gs, "covered": bool(active) or any(not g["sales_need_active"] for g in gs),
                    "status": "none" if not gs else ("expiring" if any(g["state"] == "expiring" for g in active) and
                                                     not any(g["state"] == "active" for g in active)
                                                     else "active" if active else "expired")})
    unassigned = counts.get(None)
    return {"designers": sorted(out, key=lambda x: (-x["models"], x["designer"])),
            "commercial_without_designer": unassigned["models"] if unassigned else 0,
            "hides_when_ended": bool(setting(db, "hide_on_license_expiry", False))}


class GrantIn(BaseModel):
    name: str | None = None
    kind: str | None = None
    starts_on: _date | None = None
    expires_on: _date | None = None
    auto_renews: bool | None = None
    renew_url: str | None = None
    covers_all: bool | None = None
    model_codes: list[str] | None = None
    sales_need_active: bool | None = None
    terms: str | None = None
    price: float | None = Field(None, ge=0)
    price_per: Literal["month", "year", "once"] | None = None


@router.post("/designers/{designer_id}/grants")
def add_grant(designer_id: int, body: GrantIn, db: Session = Depends(get_db), p: Principal = Depends(need("licenses"))):
    d = db.get(Designer, designer_id)
    if not d:
        raise HTTPException(404)
    if not body.name:
        raise HTTPException(400, "name the license (for example: Patreon commercial tier)")
    g = LicenseGrant(designer_id=d.id, **{k: v for k, v in body.model_dump().items() if v is not None})
    db.add(g)
    event(db, "licenses", f"Recorded commercial license '{g.name}' from {d.name}", actor=p.actor)
    db.commit()
    return grant_dict(g)


@router.patch("/grants/{grant_id}")
def edit_grant(grant_id: int, body: GrantIn, db: Session = Depends(get_db), p: Principal = Depends(need("licenses"))):
    g = db.get(LicenseGrant, grant_id)
    if not g:
        raise HTTPException(404)
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(g, k, v)
    if "expires_on" in changes:
        g.last_alert = None
    event(db, "licenses", f"Updated license '{g.name}' ({', '.join(changes)})", actor=p.actor)
    db.commit()
    return grant_dict(g)


@router.delete("/grants/{grant_id}")
def delete_grant(grant_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("licenses"))):
    g = db.get(LicenseGrant, grant_id)
    if g:
        event(db, "licenses", f"Removed license record '{g.name}'", actor=p.actor)
        db.delete(g)
        db.commit()
    return {"ok": True}


@router.post("/grants/{grant_id}/document")
async def grant_doc(grant_id: int, file: UploadFile = File(...), db: Session = Depends(get_db),
                    p: Principal = Depends(need("licenses"))):
    import hashlib
    import re as _re
    g = db.get(LicenseGrant, grant_id)
    if not g:
        raise HTTPException(404)
    data = await file.read()
    if len(data) > 50 * 1024 * 1024:
        raise HTTPException(413, "file too large")
    folder = Path(settings().data_dir) / "evidence" / "grants" / str(g.id)
    folder.mkdir(parents=True, exist_ok=True)
    name = _date.today().strftime("%Y%m%d") + "_" + (_re.sub(r"[^A-Za-z0-9._-]+", "_", file.filename or "terms.pdf")[-120:])
    (folder / name).write_bytes(data)
    g.doc_rel = str((folder / name).relative_to(settings().data_dir))
    g.doc_sha256 = hashlib.sha256(data).hexdigest()
    event(db, "licenses", f"Attached '{file.filename}' to license '{g.name}'", actor=p.actor)
    db.commit()
    return grant_dict(g)


@router.get("/grants/{grant_id}/document")
def grant_doc_get(grant_id: int, db: Session = Depends(get_db), _: Principal = Depends(need("read"))):
    g = db.get(LicenseGrant, grant_id)
    if not g or not g.doc_rel:
        raise HTTPException(404)
    path = Path(settings().data_dir) / g.doc_rel
    return FileResponse(path, filename=path.name)
