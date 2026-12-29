"""Lasers and UV printers, /api/machines/v1 (docs/machines.md): the team's machines and what each is doing.

Anyone in the team may look. Adding, naming and removing one is connecting an outside service.
"""
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import tenant
from ..auth import Principal, need
from ..clients import eufymake
from ..db import get_db, session_scope
from ..models import CraftMachine
from ..services import makers_machines as svc
from ..services.connections import encrypt

router = APIRouter(prefix="/api/machines", tags=["machines"])


class AddIn(BaseModel):
    model: str
    name: str = Field("", max_length=120)
    host: str | None = Field(None, max_length=253)
    email: str | None = Field(None, max_length=254)
    password: str | None = Field(None, max_length=200, repr=False)
    region: str = "us"
    code: str | None = Field(None, max_length=20)
    step: str | None = Field(None, max_length=4000)


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


def _one(db: Session, mid: int) -> CraftMachine:
    m = db.get(CraftMachine, mid)
    if m is None or m.team_id != tenant.current_team_id():
        raise HTTPException(404, "that machine isn't here any more")
    return m


def _look(mid: int, team: int) -> None:
    tenant.set_team(team)
    with session_scope() as db:
        m = db.get(CraftMachine, mid)
        if m is not None:
            svc.refresh(db, m)


@router.get("/v1")
def machines(p: Principal = Depends(need("view")), db: Session = Depends(get_db)):
    ids = [m.id for m in svc.rows(db)]
    if ids:
        db.rollback()                                    # hold no connection while the machines take their time
        with ThreadPoolExecutor(max_workers=min(8, len(ids))) as pool:
            list(pool.map(lambda i: _look(i, p["team_id"]), ids))
        db.expire_all()
    return {"machines": [svc.out(m) for m in svc.rows(db)], "models": [{"id": k, **v} for k, v in svc.MODELS.items()],
            "can_change": "connections" in (p.get("perms") or [])}


@router.post("/v1")
def add(body: AddIn, _: Principal = Depends(need("connections")), db: Session = Depends(get_db)):
    kind = svc.MODELS.get(body.model)
    if not kind:
        raise HTTPException(422, "choose the machine's model")
    try:
        if kind["by"] == "address":
            return {"added": [svc.out(svc.add_by_address(db, body.model, body.name, body.host or ""))]}
        if not body.email or not body.password:
            raise HTTPException(422, "give the email and the password of your eufyMake account")
        done = svc.add_by_account(db, body.model, body.email, body.password, body.region, body.code, body.step)
        return {"added": [svc.out(m) for m in done]}
    except eufymake.NeedsCode as e:
        return {"added": [], "needs_code": True, "step": encrypt({"step": e.step})}
    except (svc.MachineError, eufymake.SignInError) as e:
        raise HTTPException(422, str(e)) from None


@router.post("/v1/{mid}/pair")
def pair(mid: int, _: Principal = Depends(need("connections")), db: Session = Depends(get_db)):
    m = _one(db, mid)
    try:
        svc.pair(db, m)
    except svc.MachineError as e:
        raise HTTPException(409, str(e)) from None
    return svc.out(m)


@router.patch("/v1/{mid}")
def rename(mid: int, body: NameIn, _: Principal = Depends(need("connections")), db: Session = Depends(get_db)):
    m = _one(db, mid)
    m.name = body.name.strip() or m.name
    db.commit()
    return svc.out(m)


@router.delete("/v1/{mid}")
def remove(mid: int, _: Principal = Depends(need("connections")), db: Session = Depends(get_db)):
    db.delete(_one(db, mid))
    db.commit()
    return {"ok": True}
