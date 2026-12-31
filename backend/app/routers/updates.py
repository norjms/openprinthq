"""Release train and automatic updates, /api/updates/v1 (docs/updates.md).

Anyone signed in may read them. Changing them, and pressing Check now or Update now, needs the hub owner, or the
settings permission in the installation's first team, as for the crafts.
"""

from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import current
from ..db import get_db
from ..models import Installation
from ..services import owners, updates
from .crafts import may_change

router = APIRouter(prefix="/api/updates", tags=["updates"])


class TrainOut(BaseModel):
    id: str
    label: str
    summary: str


class UpdatesOut(BaseModel):
    train: str
    automatic: bool
    trains: list[TrainOut]
    can_change: bool
    opens_installer: bool            # this person may open the installer itself, at /manage
    installer: bool                  # an installer that can update this hub is answering
    requested: str | None            # check | install, pressed and not taken by the installer yet
    status: dict[str, Any] | None    # how updates stand, as the installer last said (docs/updates.md)
    status_at: datetime | None


class UpdatesIn(BaseModel):
    train: Literal["stable", "beta", "nightly"] | None = None
    automatic: bool | None = None


def _answer(row: Installation | None, p: dict) -> UpdatesOut:
    asked = updates.request(row)
    return UpdatesOut(train=updates.train(row), automatic=bool(row and row.auto_update),
                      trains=[TrainOut(id=k, label=v[0], summary=v[1]) for k, v in updates.TRAINS.items()],
                      can_change=may_change(p),
                      opens_installer=owners.may_open_installer(p.get("role"), bool(p.get("platform_admin"))),
                      installer=updates.answering(row),
                      requested=asked["kind"] if asked else None, status=row.update_status if row else None,
                      status_at=row.update_status_at if row else None)


def _row(db: Session, p: dict) -> Installation:
    if not may_change(p):
        raise HTTPException(403, "only the hub owner or an admin of the first team can change updates")
    row = db.get(Installation, 1)
    if row is None:
        raise HTTPException(503, "the hub is still starting; try again in a moment")
    return row


@router.get("/v1", response_model=UpdatesOut)
def get_updates(p=Depends(current), db: Session = Depends(get_db)) -> UpdatesOut:
    return _answer(db.get(Installation, 1), p)


@router.put("/v1", response_model=UpdatesOut)
def put_updates(body: UpdatesIn, p=Depends(current), db: Session = Depends(get_db)) -> UpdatesOut:
    row = _row(db, p)
    if body.train is not None:
        if body.train != updates.train(row):
            updates.ask(row, "check")   # so the page shows what the new train has at once
        row.release_train = body.train
    if body.automatic is not None:
        row.auto_update = body.automatic
    db.commit()
    return _answer(row, p)


@router.post("/v1/{kind}", response_model=UpdatesOut, status_code=202)
def ask_installer(kind: Literal["check", "install"], p=Depends(current), db: Session = Depends(get_db)) -> UpdatesOut:
    """Asks whoever runs this installation to look for a new version, or to install the one that is ready."""
    row = _row(db, p)
    if not updates.answering(row):
        raise HTTPException(409, "the OpenPrintHQ installer is not answering, so nothing can be installed from here")
    updates.ask(row, kind)
    db.commit()
    return _answer(row, p)
