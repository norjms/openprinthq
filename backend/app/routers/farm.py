"""Farm: the farm's queue as the hub mirrors it, and plate checks after each print."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from ..auth import need, need_to_stop, Principal
from ..db import get_db
from ..clients.base import ApiError
from ..services import printer_access
from ..kv import set_setting, setting
from ..models import FarmJob, PlateCheck
from ..services import farm
from ..services.connections import NotConnected

router = APIRouter()


def _actor(p: Principal) -> str:
    return p.get("username") or p.get("email") or "someone"


def _mine(db, p, items):
    """Jobs, plate checks and maintenance of the caller's own printers; what names no printer stays."""
    return printer_access.visible_items(db, p, items, name_fields=("printer",))


@router.get("/api/farm")
def overview(live: bool = True, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    out = farm.overview(db, live_printers=live)
    out["printers"] = printer_access.visible(db, p, out.get("printers"))
    for k in ("queue", "history", "checks", "recent_checks"):
        out[k] = _mine(db, p, out.get(k))
    out["blocked"] = sum(1 for q in out["queue"] or [] if q.get("blocked"))
    return out


@router.get("/api/farm/cameras")
def cameras(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Whether each printer has a camera ("on", "off", "none", or null when the farm cannot say), so a page never
    keeps asking a printer without one for pictures."""
    from ..clients import farm as farm_client
    try:
        states = farm_client().camera_states()
    except (ApiError, NotConnected):
        states = []
    return {"cameras": {x["name"]: x["camera"] for x in printer_access.visible(db, p, states)}}


class HideCodeIn(BaseModel):
    code: str
    printer: str | None = None


@router.get("/api/farm/hidden-errors")
def hidden_errors(db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    from ..services import printer_status
    return {"hidden": printer_status.hidden_list(db)}


@router.post("/api/farm/hidden-errors")
def hide_error(body: HideCodeIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from ..services import printer_status
    if body.printer:
        printer_access.require(db, p, body.printer)
    else:
        printer_access.require_all(db, p)
    try:
        row = printer_status.hide(db, body.code, body.printer, _actor(p))
    except ValueError:
        raise HTTPException(400, "no code")
    db.commit()
    return {"code": printer_status.norm(body.code), **row}


@router.delete("/api/farm/hidden-errors/{code}")
def unhide_error(code: str, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from ..services import printer_status
    printer_access.require_all(db, p)
    gone = printer_status.unhide(db, code)
    db.commit()
    return {"removed": gone}


@router.get("/api/farm/jobs")
def jobs(q: str | None = None, status: str | None = None, printer: str | None = None, limit: int = 100,
         db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Search the mirrored queue (active and finished jobs)."""
    from ..models import Model
    s = select(FarmJob)
    if q:
        s = s.where(FarmJob.name.ilike(f"%{q}%"))
    if status:
        s = s.where(FarmJob.status.in_([x.strip() for x in status.split(",") if x.strip()]))
    if printer:
        s = s.where(FarmJob.printer_name == printer)
    rows = list(db.execute(s.order_by(FarmJob.id.desc()).limit(max(1, min(limit, 500)))).scalars())
    ids = {r.model_id for r in rows if r.model_id}
    models = {m.id: m for m in db.execute(select(Model).where(Model.id.in_(ids))).scalars()} if ids else {}
    return {"jobs": _mine(db, p, [farm.job_dict(r, models) for r in rows])}


@router.post("/api/farm/sync")
def sync_now(db: Session = Depends(get_db), _: Principal = Depends(need("farm_queue"))):
    try:
        out = farm.sync(db)
    except NotConnected:
        raise HTTPException(400, "The farm isn't connected")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"The farm: {(getattr(e, 'message', None) or str(e))[:300]}")
    db.commit()
    return out


@router.get("/api/farm/jobs/{job_id}/preflight")
def job_preflight(job_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Why a queued job isn't printing, from the farm itself, printer by printer."""
    fj = db.get(FarmJob, job_id)
    if not fj:
        raise HTTPException(404, "no such job")
    printer_access.require_job(db, p, fj)
    w = farm._client()
    if not w.has("preflight"):
        raise HTTPException(400, "this farm can't explain its queue")
    try:
        return w.preflight(fj.external_id)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"farm: {(getattr(e, 'message', None) or str(e))[:300]}")


@router.get("/api/farm/stats")
def queue_stats(days: int = 30, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """The farm's own queue statistics (success rate, wait and print times, retries, per printer)."""
    w = farm._client()
    if not w.has("queue_stats"):
        raise HTTPException(400, "this farm has no queue statistics")
    try:
        return w.queue_stats(days)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"farm: {(getattr(e, 'message', None) or str(e))[:300]}")


class FarmSettings(BaseModel):
    plate_checks: bool | None = None
    stagger_minutes: float | None = None
    order_routing: str | None = None
    route_test_orders: bool | None = None
    alert_rules: dict | None = None
    ship_within_days: float | None = None
    turnaround_minutes: float | None = None
    max_retries: int | None = None
    filament_low_g: float | None = None
    filament_low_again: int | None = None     # a spool that was dismissed for good and counts again
    spool_archive: bool | None = None
    spool_archive_g: float | None = None
    door_minutes: int | None = None
    door_materials: list[str] | None = None


def _settings_view(db) -> dict:
    from ..kv import setting
    from ..services import alerts, filament_stock, print_watch, schedule
    door = print_watch.door_rule(db)
    return {"door_minutes": door["minutes"], "door_materials": door["materials"], "filament_low_g": filament_stock.low_g(db),
            "filament_low_quiet": [{"spool": k, **v} for k, v in filament_stock.quiet(db).items()],
            "spool_archive": filament_stock.archive_rule(db)["on"], "spool_archive_g": filament_stock.archive_rule(db)["g"], "plate_checks": farm.gate_on(db), "stagger_minutes": float(setting(db, "stagger_minutes", 3) or 0),
            "order_routing": farm.routing(db), "route_test_orders": bool(setting(db, "route_test_orders", False)),
            "alert_rules": alerts.rules(db), "alert_events": {k: v[0] for k, v in alerts.EVENTS.items()},
            "urgent_events": [k for k, v in alerts.EVENTS.items() if v[1]],
            "channels_configured": alerts.configured(), "channels": list(alerts.CHANNELS),
            "ship_within_days": schedule.ship_days(db), "turnaround_minutes": schedule.turnaround(db).total_seconds() / 60,
            "max_retries": farm.max_retries(db)}


@router.get("/api/farm/settings")
def farm_settings_get(db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    return _settings_view(db)


@router.put("/api/farm/settings")
def farm_settings(body: FarmSettings, db: Session = Depends(get_db), p: Principal = Depends(need("settings"))):
    from ..jobs import event
    from ..services import alerts
    if body.plate_checks is not None:
        set_setting(db, "plate_checks", body.plate_checks)
    if body.stagger_minutes is not None:
        if not 0 <= body.stagger_minutes <= 60:
            raise HTTPException(400, "stagger is 0 to 60 minutes")
        set_setting(db, "stagger_minutes", body.stagger_minutes)
    if body.ship_within_days is not None:
        if not 0 < body.ship_within_days <= 60:
            raise HTTPException(400, "ship within 1 to 60 days")
        set_setting(db, "ship_within_days", body.ship_within_days)
    if body.turnaround_minutes is not None:
        if not 0 <= body.turnaround_minutes <= 240:
            raise HTTPException(400, "turnaround is 0 to 240 minutes")
        set_setting(db, "turnaround_minutes", body.turnaround_minutes)
    if body.max_retries is not None:
        if not 0 <= body.max_retries <= 10:
            raise HTTPException(400, "retries are 0 to 10")
        set_setting(db, "farm_max_retries", body.max_retries)
    if body.filament_low_g is not None:
        if not 0 <= body.filament_low_g <= 5000:
            raise HTTPException(400, "low filament is 0 to 5000 g")
        set_setting(db, "filament_low_g", body.filament_low_g)
    if body.filament_low_again is not None:
        from ..services import filament_stock
        filament_stock.set_quiet(db, body.filament_low_again, False)
    if body.spool_archive is not None or body.spool_archive_g is not None:
        from ..services import filament_stock
        was = filament_stock.archive_rule(db)
        g = was["g"] if body.spool_archive_g is None else body.spool_archive_g
        if not 0 <= g <= 200:
            raise HTTPException(400, "a used-up spool has 0 to 200 g left")
        set_setting(db, "spool_archive", {"on": was["on"] if body.spool_archive is None else body.spool_archive, "g": g})
    if body.door_minutes is not None or body.door_materials is not None:
        from ..services import print_watch
        was = print_watch.door_rule(db)
        try:
            set_setting(db, "door_rule", print_watch.clean_door_rule(
                was["minutes"] if body.door_minutes is None else body.door_minutes,
                was["materials"] if body.door_materials is None else body.door_materials))
        except ValueError as e:
            raise HTTPException(400, str(e))
    if body.route_test_orders is not None:
        set_setting(db, "route_test_orders", body.route_test_orders)
    if body.order_routing is not None:
        if body.order_routing not in farm.ROUTING:
            raise HTTPException(400, "order routing is hub or off")
        if body.order_routing != farm.routing(db):
            set_setting(db, "order_routing", body.order_routing)
            event(db, "team", f"Order routing set to {body.order_routing}", actor=_actor(p))
    if body.alert_rules is not None:
        try:
            set_setting(db, "alert_rules", {**(setting(db, "alert_rules") or {}), **alerts.clean_rules(body.alert_rules)})
        except ValueError as e:
            raise HTTPException(400, str(e))
    db.commit()
    return _settings_view(db)


@router.post("/api/farm/alerts/test")
def alerts_test(p: Principal = Depends(need("farm_control"))):
    from ..services import alerts
    ok, msg = alerts.send_test(user_id=p.get("user_id"))
    return {"ok": ok, "message": msg}


@router.get("/api/plate-checks/{cid}/photo")
def check_photo(cid: int, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    from fastapi.responses import FileResponse
    from ..services.alerts import photo_path
    c = _check(db, cid, p)
    path = photo_path(c.photo)
    if not path:
        raise HTTPException(404)
    return FileResponse(path, media_type="image/jpeg")


class PassIn(BaseModel):
    set_ready: bool = True
    note: str | None = None


class FailIn(BaseModel):
    reason: str
    note: str | None = None
    reprint: bool = False
    set_ready: bool = True


def _check(db, cid, p: Principal) -> PlateCheck:
    c = db.get(PlateCheck, cid)
    if not c:
        raise HTTPException(404)
    printer_access.require(db, p, c.printer_name)
    return c


@router.post("/api/plate-checks/{cid}/pass")
def check_pass(cid: int, body: PassIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    c = _check(db, cid, p)
    try:
        farm.pass_check(db, c, _actor(p), set_ready=body.set_ready, note=body.note)
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.commit()
    return farm.check_dict(c, {})


@router.post("/api/plate-checks/{cid}/fail")
def check_fail(cid: int, body: FailIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    c = _check(db, cid, p)
    try:
        farm.fail_check(db, c, _actor(p), body.reason, note=body.note, reprint=body.reprint, set_ready=body.set_ready)
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.commit()
    return farm.check_dict(c, {})


@router.post("/api/plate-checks/{cid}/skip")
def check_skip(cid: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    c = _check(db, cid, p)
    try:
        farm.skip_check(db, c, _actor(p))
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.commit()
    return farm.check_dict(c, {})


@router.post("/api/plate-checks/{cid}/retry-ready")
def check_retry_ready(cid: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Setting Ready failed (printer offline, busy): try again."""
    c = _check(db, cid, p)
    if c.state == "waiting":
        raise HTTPException(400, "pass or fail the plate first")
    farm.request_ready(db, c)
    db.commit()
    return farm.check_dict(c, {})


def waiting_count(db: Session) -> int:
    return db.execute(select(func.count(PlateCheck.id)).where(PlateCheck.state == "waiting")).scalar() or 0


# ---------- timeline and order dates ----------

@router.get("/api/farm/timeline")
def timeline(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    from ..services import schedule
    out = schedule.build(db)
    out["lanes"] = printer_access.visible_items(db, p, out.get("lanes"), id_field="printer_id", name_fields=("printer",))
    return out


class DueIn(BaseModel):
    due_at: str | None = None      # ISO date or datetime; empty = back to the default


@router.put("/api/orders/{order_id}/due")
def order_due(order_id: int, body: DueIn, db: Session = Depends(get_db), _: Principal = Depends(need("farm_queue"))):
    from ..models import Order
    from ..services import schedule
    o = db.get(Order, order_id)
    if not o:
        raise HTTPException(404)
    if body.due_at:
        try:
            o.due_at = schedule.due_from(body.due_at)
        except ValueError:
            raise HTTPException(400, "due date must be YYYY-MM-DD or a full date and time")
    else:
        o.due_at = schedule.default_due(db, o)
    o.late_alerted_at = None
    db.commit()
    return {"due_at": o.due_at.isoformat() if o.due_at else None}


class PrioIn(BaseModel):
    priority: int = 75


@router.post("/api/orders/{order_id}/prioritise")
def order_prioritise(order_id: int, body: PrioIn, db: Session = Depends(get_db), _: Principal = Depends(need("farm_queue"))):
    from ..services import schedule
    if body.priority not in (25, 50, 75, 100):
        raise HTTPException(400, "priority is 25, 50, 75 or 100")
    try:
        out = schedule.prioritise(db, order_id, body.priority)
    except ValueError as e:
        raise HTTPException(404, str(e))
    db.commit()
    return out


# ---------- maintenance ----------

@router.get("/api/maintenance")
def maint_overview(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    from ..services import maintenance
    return my_maintenance(db, p, maintenance.overview(db))


def my_maintenance(db: Session, p: Principal, out: dict) -> dict:
    """The maintenance page, kept to the caller's printers."""
    if printer_access.allowed(db, p) is None:
        return out
    for k in ("open", "recent", "plans"):
        out[k] = _mine(db, p, out.get(k))
    out["hours"] = {n: h for n, h in (out.get("hours") or {}).items() if printer_access.may_use(db, p, n)}
    out["down"] = _mine_down(db, p, out.get("down"))
    return out


def _mine_down(db, p, down):
    if isinstance(down, dict):
        return {n: v for n, v in down.items() if printer_access.may_use(db, p, n)}
    return [x for x in down or [] if printer_access.may_use(db, p, x if isinstance(x, str) else x.get("printer") or x.get("printer_name"))]


def _maint(db: Session, p: Principal, model, row_id: int):
    """A maintenance task or plan on one of the caller's printers."""
    row = db.get(model, row_id)
    if not row:
        raise HTTPException(404)
    printer_access.require(db, p, row.printer_name)
    return row


class TaskIn(BaseModel):
    printer: str
    title: str
    parts: list[dict] = []
    notes: str | None = None
    due_at: str | None = None
    out_of_service: bool = False


@router.post("/api/maintenance/tasks")
def maint_task_new(body: TaskIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from datetime import datetime, timezone
    from ..models import MaintTask
    from ..services import maintenance
    if not body.printer.strip() or not body.title.strip():
        raise HTTPException(400, "printer and title are needed")
    printer_access.require(db, p, body.printer.strip())
    try:
        parts = maintenance.clean_parts(body.parts)
        due = datetime.fromisoformat(body.due_at).replace(tzinfo=timezone.utc) if body.due_at else maintenance.now()
    except ValueError as e:
        raise HTTPException(400, str(e))
    t = MaintTask(printer_name=body.printer.strip(), title=body.title.strip()[:300], parts=parts, notes=body.notes,
                  due_at=due, created_by=_actor(p))
    db.add(t)
    db.flush()
    if body.out_of_service:
        try:
            maintenance.set_out_of_service(db, t, True, _actor(p))
        except Exception as e:  # noqa: BLE001
            t.farm_note = f"Couldn't take {t.printer_name} out of service: {(getattr(e, 'message', None) or str(e))[:200]}"
    db.commit()
    return maintenance.task_dict(t)


class ServiceIn(BaseModel):
    out_of_service: bool


@router.post("/api/maintenance/tasks/{tid}/service")
def maint_task_service(tid: int, body: ServiceIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Take the task's printer out of service in the farm (no new jobs), or bring it back."""
    from ..models import MaintTask
    from ..services import maintenance
    t = _maint(db, p, MaintTask, tid)
    if t.state != "open" and body.out_of_service:
        raise HTTPException(400, "the task is closed")
    try:
        maintenance.set_out_of_service(db, t, body.out_of_service, _actor(p))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Farm: {(getattr(e, 'message', None) or str(e))[:300]}")
    db.commit()
    return maintenance.task_dict(t)


@router.post("/api/maintenance/sync")
def maint_sync(db: Session = Depends(get_db), _: Principal = Depends(need("farm_control"))):
    """Pull the farm's maintenance items now and open any tasks that are due."""
    from ..services import maintenance
    out = maintenance.check_plans(db)
    db.commit()
    return out


class DoneIn(BaseModel):
    notes: str | None = None
    parts: list[dict] | None = None


@router.post("/api/maintenance/tasks/{tid}/done")
def maint_task_done(tid: int, body: DoneIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from ..models import MaintTask
    from ..services import maintenance
    t = _maint(db, p, MaintTask, tid)
    try:
        maintenance.complete(db, t, _actor(p), notes=body.notes, parts=body.parts)
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.commit()
    return maintenance.task_dict(t)


@router.post("/api/maintenance/tasks/{tid}/dismiss")
def maint_task_dismiss(tid: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from ..models import MaintTask
    from ..services import maintenance
    t = _maint(db, p, MaintTask, tid)
    try:
        maintenance.skip(db, t, _actor(p))
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.commit()
    return maintenance.task_dict(t)


class PlanIn(BaseModel):
    printer: str
    title: str
    every_hours: float | None = None
    every_days: float | None = None
    parts: list[dict] = []
    notes: str | None = None
    active: bool = True
    last_done_at: str | None = None


def _plan_fields(body: PlanIn) -> dict:
    from datetime import datetime, timezone
    from ..services import maintenance
    if not body.every_hours and not body.every_days:
        raise HTTPException(400, "give print hours, days, or both")
    if (body.every_hours is not None and body.every_hours <= 0) or (body.every_days is not None and body.every_days <= 0):
        raise HTTPException(400, "intervals must be above 0")
    try:
        parts = maintenance.clean_parts(body.parts)
        last = datetime.fromisoformat(body.last_done_at).replace(tzinfo=timezone.utc) if body.last_done_at else None
    except ValueError as e:
        raise HTTPException(400, str(e))
    out = {"printer_name": body.printer.strip(), "title": body.title.strip()[:200], "every_hours": body.every_hours,
           "every_days": body.every_days, "parts": parts, "notes": body.notes, "active": body.active}
    if last:
        out["last_done_at"] = last
    return out


@router.post("/api/maintenance/plans")
def maint_plan_new(body: PlanIn, db: Session = Depends(get_db), who: Principal = Depends(need("farm_control"))):
    from ..models import MaintPlan
    from ..services import maintenance
    p = MaintPlan(**_plan_fields(body))
    printer_access.require(db, who, p.printer_name)
    db.add(p)
    db.flush()
    maintenance.check_plans(db)
    db.commit()
    return maintenance.plan_dict(db, p)


@router.put("/api/maintenance/plans/{pid}")
def maint_plan_edit(pid: int, body: PlanIn, db: Session = Depends(get_db), who: Principal = Depends(need("farm_control"))):
    from ..models import MaintPlan
    from ..services import maintenance
    p = _maint(db, who, MaintPlan, pid)
    if p.farm_schedule_id:
        # linked to the farm: the task and its interval are the farm's; the hub keeps parts, notes and on/off
        try:
            p.parts = maintenance.clean_parts(body.parts)
        except ValueError as e:
            raise HTTPException(400, str(e))
        p.notes, p.active = body.notes, body.active
    else:
        printer_access.require(db, who, body.printer.strip())
        for k, v in _plan_fields(body).items():
            setattr(p, k, v)
        maintenance.count_hours(db)
    db.commit()
    return maintenance.plan_dict(db, p)


@router.delete("/api/maintenance/plans/{pid}")
def maint_plan_delete(pid: int, db: Session = Depends(get_db), who: Principal = Depends(need("farm_control"))):
    """Removes the plan only; its past tasks stay in the history."""
    from ..models import MaintPlan
    p = _maint(db, who, MaintPlan, pid)
    if p.farm_schedule_id:
        raise HTTPException(400, "this plan comes from the farm's maintenance: turn it off here or remove it there")
    db.delete(p)
    db.commit()
    return {"ok": True}


# ---------- reports ----------

@router.get("/api/reports/farm")
def report_farm(days: int = 30, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    from ..services import reports
    return reports.farm(db, max(1, min(days, 366)))


@router.get("/api/reports/prints")
def report_prints(days: int = 30, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """The prints that ended with grams per filament and tags, and totals per color and per tag."""
    from ..services import reports
    return reports.prints(db, max(1, min(days, 366)))


class TagsIn(BaseModel):
    jobs: list[int]
    add: list[str] = []
    remove: list[str] = []


@router.post("/api/farm/jobs/tags")
def job_tags(body: TagsIn, db: Session = Depends(get_db), _: Principal = Depends(need("farm_queue"))):
    """Put words on jobs, or take them off. `jobs` are the hub's own numbers, as /api/reports/prints lists them."""
    from ..services import reports
    n = reports.set_tags(db, body.jobs, body.add, body.remove)
    db.commit()
    return {"changed": n}


@router.get("/api/reports/filament")
def report_filament(days: int = 30, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """Filament really used vs estimated: by source (printer, weighed, progress, estimate) and recent weigh-ins."""
    from ..services import filament_use
    return filament_use.summary(db, max(1, min(days, 366)))


class MeasureIn(BaseModel):
    days: int = 3


@router.post("/api/farm/filament/measure")
def filament_measure(body: MeasureIn, db: Session = Depends(get_db), _: Principal = Depends(need("farm_control"))):
    """Measure finished jobs again now (printer history first), for the last `days` days."""
    from ..services import filament_use
    out = filament_use.measure_recent(db, max(1, min(body.days, 120)))
    db.commit()
    return out


class MoonrakerIn(BaseModel):
    urls: dict[str, str]


@router.get("/api/farm/filament/printers")
def filament_printers(db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """Printers whose own history gives real filament use (found Klipper printers plus overrides)."""
    from ..kv import setting
    from ..services import filament_use
    return {"printers": filament_use.klipper_hosts(db), "overrides": setting(db, "moonraker_urls") or {}}


@router.put("/api/farm/filament/printers")
def filament_printers_set(body: MoonrakerIn, db: Session = Depends(get_db), _: Principal = Depends(need("admin"))):
    """Add or override a printer's Moonraker URL ("" turns one off); keyed by the printer's name in the farm."""
    from ..services import filament_use
    urls = {k.strip(): v.strip() for k, v in body.urls.items() if k.strip()}
    for v in urls.values():
        if v and not v.startswith(("http://", "https://")):
            raise HTTPException(400, "Moonraker URLs start with http:// or https://")
    set_setting(db, "moonraker_urls", urls)
    db.commit()
    return {"printers": filament_use.klipper_hosts(db), "overrides": urls}


@router.get("/api/reports/profit")
def report_profit(days: int = 30, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    from ..services import reports
    return reports.profit(db, max(1, min(days, 366)))


@router.get("/api/reports/orders")
def report_orders(days: int = 30, by: str = "tag", db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    """What sells and when: units ordered per tag, category or color, over the days, weeks or months of the period."""
    from ..services import order_heat
    if by not in order_heat.BY:
        raise HTTPException(400, "Orders can be shown by tag, category or color.")
    return order_heat.build(db, max(1, min(days, 366)), by)


@router.get("/api/reports/{kind}.csv")
def report_csv(kind: str, days: int = 30, db: Session = Depends(get_db), _: Principal = Depends(need("view"))):
    from fastapi.responses import Response
    from ..services import reports
    if kind not in reports.CSV:
        raise HTTPException(404)
    days = max(1, min(days, 366))
    return Response(reports.csv_text(db, kind, days), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="artisan-{kind}-{days}d.csv"'})


# ---------- printer and queue controls on the Farm page (the same verbs as the mobile API) ----------

class FarmCommandIn(BaseModel):
    command: str
    args: dict | None = None
    confirm: bool = False


@router.post("/api/farm/printers/{name}/command")
def farm_printer_command(name: str, body: FarmCommandIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Clear the plate, pause, resume, cancel, light, home, preheat, cool down: whatever the farm supports."""
    printer_access.require(db, p, name)
    from .mobile import PRINTER_COMMANDS
    from ..jobs import event
    if body.command not in PRINTER_COMMANDS:
        raise HTTPException(400, f"command must be one of {', '.join(sorted(PRINTER_COMMANDS))}")
    try:
        out = farm._client().command(name, body.command, body.args, confirm=body.confirm)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])
    if body.command == "set_ready":
        farm.plate_cleared(db, name)
    event(db, "farm", f"{name}: {body.command} from the Farm page", actor=_actor(p))
    db.commit()
    return {"ok": True, "result": out}


@router.get("/api/farm/printers/{name}/paused")
def farm_printer_paused(name: str, db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """Whether its print is paused, why, and the steps that let it go on (services/paused.py)."""
    printer_access.require(db, p, name)
    from ..services import paused
    try:
        return paused.look(db, farm._client(), name)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])


class GoOnIn(BaseModel):
    action: str | None = None
    error: str | None = None
    clear: bool = False       # take the printer's other alerts off the list too


@router.post("/api/farm/printers/{name}/go-on")
def farm_printer_go_on(name: str, body: GoOnIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Let a paused print go on, with the step the printer has for its error or a plain resume."""
    printer_access.require(db, p, name)
    from ..jobs import event
    from ..services import error_texts, paused
    c = farm._client()
    try:
        did = paused.go_on(c, name, body.action, body.error)
    except ValueError as e:
        raise HTTPException(409, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])
    if body.clear:
        # Not the error that was just tried again: if it comes back, its alert has to show at once.
        try:
            for a in c.alarms(state="active", printer=name):
                if error_texts.norm(a.get("full_code") or a.get("code")) != error_texts.norm(body.error):
                    c.dismiss_alarm(int(a["id"]), _actor(p))
        except Exception:  # noqa: BLE001 - the print goes on, which is what was asked
            pass
    event(db, "farm", f"{name}: {did} (its paused print)", actor=_actor(p))
    db.commit()
    return {"ok": True, "did": did}


class FarmServiceIn(BaseModel):
    down: bool
    reason: str | None = None


@router.post("/api/farm/printers/{name}/service")
def farm_printer_service(name: str, body: FarmServiceIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Out of service (no new jobs; a running print carries on) or back in service."""
    printer_access.require(db, p, name)
    from ..jobs import event
    try:
        farm._client().set_down(name, body.down, (body.reason or "").strip() or f"Set from the Farm page by {_actor(p)}")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])
    event(db, "farm", f"{name}: {'out of service' if body.down else 'back in service'} from the Farm page", actor=_actor(p))
    db.commit()
    return {"ok": True}


class FarmPriorityIn(BaseModel):
    priority: int


@router.post("/api/farm/jobs/{job_id}/priority")
def farm_job_priority(job_id: str, body: FarmPriorityIn, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    from ..jobs import event
    if not 1 <= body.priority <= 100:
        raise HTTPException(400, "priority is 1 to 100 (25 low, 50 normal, 75 high, 100 urgent)")
    fj = db.execute(select(FarmJob).where(FarmJob.external_id == str(job_id))).scalar()
    printer_access.require_job(db, p, fj)
    try:
        farm._client().set_priority(job_id, body.priority)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])
    if fj:
        fj.priority = body.priority
    event(db, "farm", f"Job {job_id} priority {body.priority} from the Farm page", actor=_actor(p))
    db.commit()
    return {"ok": True}


@router.post("/api/farm/jobs/{job_id}/cancel")
def farm_job_cancel(job_id: str, db: Session = Depends(get_db), p: Principal = Depends(need("farm_queue"))):
    """A job that hasn't started leaves the queue; a printing one is stopped."""
    from ..jobs import event
    fj = db.execute(select(FarmJob).where(FarmJob.external_id == str(job_id))).scalar()
    printing = bool(fj and fj.status in ("printing", "paused", "resuming"))
    printer_access.require_job(db, p, fj)
    need_to_stop(p, printing)
    try:
        if printing:
            farm._client().cancel_job(int(job_id))
        else:
            farm._client().cancel_queued(job_id, f"Canceled from the Farm page by {_actor(p)}")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])
    event(db, "farm", f"Job {job_id} canceled from the Farm page", actor=_actor(p))
    db.commit()
    return {"ok": True}


# ---- alarm feed (OpenPrintHQ engines from 2026-11-07; capability "alarms") ----

def _alarm_call(fn):
    try:
        return fn()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, (getattr(e, "message", None) or str(e))[:300])


@router.get("/api/farm/alarms")
def farm_alarms(state: str = "active", printer: str | None = None, unacknowledged: bool = False,
                db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    """What every printer is reporting: active alarms worst first, or history (state=cleared|all)."""
    if state not in ("active", "cleared", "all"):
        raise HTTPException(400, "state is active, cleared or all")
    printer_access.require(db, p, printer)
    from ..services import error_texts
    return {"alarms": error_texts.alarms(printer_access.visible_items(db, p, _alarm_call(
        lambda: farm._client().alarms(state=state, printer=printer, unacknowledged=unacknowledged))), db)}


@router.get("/api/farm/alarms/summary")
def farm_alarm_summary(db: Session = Depends(get_db), p: Principal = Depends(need("view"))):
    return printer_access.alarm_summary(db, p, _alarm_call(lambda: farm._client().alarm_summary()))


def _my_alarm(db: Session, p: Principal, alarm_id: int):
    if printer_access.allowed(db, p) is not None:
        a = _alarm_call(lambda: farm._client().alarm(alarm_id))
        if not a or not printer_access.visible_items(db, p, [a]):
            raise HTTPException(404, "no such alarm")


@router.post("/api/farm/alarms/{alarm_id}/dismiss")
def farm_alarm_dismiss(alarm_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    """Take an alarm off the list while the printer still reports it. It shows again when it stops and comes back."""
    from ..jobs import event
    _my_alarm(db, p, alarm_id)
    out = _alarm_call(lambda: farm._client().dismiss_alarm(alarm_id, _actor(p)))
    event(db, "farm", f"Alarm {alarm_id} cleared from a printer's status", actor=_actor(p))
    db.commit()
    return {"ok": True, **(out or {})}


@router.post("/api/farm/alarms/{alarm_id}/ack")
def farm_alarm_ack(alarm_id: int, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    from ..jobs import event
    _my_alarm(db, p, alarm_id)
    out = _alarm_call(lambda: farm._client().ack_alarm(alarm_id, _actor(p)))
    event(db, "farm", f"Alarm {alarm_id} acknowledged from the Farm page", actor=_actor(p))
    db.commit()
    return {"ok": True, **(out or {})}


@router.post("/api/farm/printers/{name}/alarms/ack")
def farm_printer_alarms_ack(name: str, db: Session = Depends(get_db), p: Principal = Depends(need("farm_control"))):
    printer_access.require(db, p, name)
    from ..jobs import event
    out = _alarm_call(lambda: farm._client().ack_printer_alarms(name, _actor(p)))
    event(db, "farm", f"{name}: alarms acknowledged from the Farm page", actor=_actor(p))
    db.commit()
    return {"ok": True, **(out or {})}
