"""Idempotent one-time wiring of the external systems (safe to re-run)."""
import secrets
from urllib.parse import urlsplit

from sqlalchemy.orm import Session

from ..clients import woo, farm, inventree
from ..clients.base import ApiError
from ..config import settings
from ..jobs import PermanentError
from . import dam as damsvc, connections
from .connections import NotConnected
from .shop import setting, set_setting


def hook_url(db: Session, service: str) -> str:
    """The first team keeps the original webhook URLs; other teams get their own path."""
    from .teams import current_team
    t = current_team(db)
    base = f"{settings().public_url}/hooks/{service}"
    return base if t.id == 1 else f"{base}/{t.slug}"


def farm_hook_url(db: Session) -> str:
    """Where the farm reports: the hub's address beside it when it has one (HUB_INTERNAL_URL), else its public one."""
    inside = settings().internal_url.strip().rstrip("/")
    return inside + urlsplit(hook_url(db, "openprinthq")).path if inside else hook_url(db, "openprinthq")


WOO_TOPICS = ["order.created", "order.updated", "product.updated"]
FARM_EVENTS = ["queue.job_submitted", "queue.job_assigned", "queue.job_printing", "queue.job_completed", "queue.job_failed",
             "queue.job_cancelled", "printer.online", "printer.offline", "alarm.raised", "alarm.cleared",
             "vision.failure_detected", "shop.order.fulfilled", "shop.order.status_changed", "shop.order.ready_to_ship", "sensor.alert",
             "print.no_spool"]
FARM_HOOK = "OpenPrintHQ"      # the name the farm's webhook to the hub has there (clients/openprinthq_api.py)
INV_CATEGORIES = ["Hardware", "Hardware/Magnets", "Hardware/Fasteners", "Hardware/Heat-set inserts", "Hardware/Bearings",
                  "Electronics", "Electronics/LEDs", "Packaging", "Packaging/Boxes", "Packaging/Bags", "Packaging/Labels",
                  "Packaging/Fill", "Finishing", "Finishing/Felt pads", "Finishing/Adhesives"]
INV_LOCATIONS = ["Workshop", "Workshop/Parts bins", "Workshop/Packaging shelf"]


def run(db: Session) -> dict:
    out, refused = {}, []
    try:
        out.update(_woo(db))
    except NotConnected as e:
        out["woo"] = str(e)
    except ApiError as e:
        out["woo"] = str(e)[:300]
        refused.append(f"WooCommerce: {e.message[:300]}")
    try:
        out.update(_farm(db))
    except NotConnected as e:
        out["farm"] = str(e)
    from . import stores
    if stores.connected("shopify"):
        try:
            out["shopify_webhooks"] = stores.shopify_webhooks(db)
        except Exception as e:  # noqa: BLE001  (the other apps still get set up)
            out["shopify"] = f"{type(e).__name__}: {getattr(e, 'message', e)}"[:300]
            refused.append(f"Shopify: {getattr(e, 'message', e)}"[:300])
    if stores.connected("etsy"):
        out["etsy_webhooks"] = ("add the order webhooks in Etsy's Webhook portal: "
                                f"{hook_url(db, 'etsy')} for order.paid, order.canceled and order.shipped")
    try:
        out["dam_fields"] = damsvc.ensure_fields(db)
    except NotConnected as e:
        out["dam"] = str(e)
    try:
        out["inventree"] = _inventree()
    except NotConnected as e:
        out["inventree"] = str(e)
    set_setting(db, "setup_done", True)
    if refused:         # said, instead of a job that is done with the refusal inside it; what was set up stays
        db.commit()
        raise PermanentError("the order notices were not turned on. " + ". ".join(refused))
    return out


def _woo(db: Session) -> dict:
    out = {}
    cfg = connections.get("woo")
    secret = cfg.get("webhook_secret")
    fresh = not secret
    if fresh:
        secret = secrets.token_hex(24)
        connections.save(db, "woo", None, {"webhook_secret": secret})
        db.commit()         # kept whatever the store says next: its notices are signed with it from now on
    url = hook_url(db, "woo")
    have = {(w["topic"], w["delivery_url"]): w for w in woo().list_webhooks()}
    made = []
    for t in WOO_TOPICS:
        w = have.get((t, url))
        if w:
            if fresh or w.get("status") != "active":
                woo().update_webhook(w["id"], {"status": "active", "secret": secret})
            continue
        woo().create_webhook(f"OpenPrintHQ {t}", t, url, secret)
        made.append(t)
    out["woo_webhooks_created"] = made
    set_setting(db, "woo_notices", True)
    return out


def farm_reports(db: Session) -> dict:
    """The farm tells the hub about printers and jobs at once, from its first connection on: nobody has to press Set
    up connected apps for it. Safe to repeat; it changes nothing once the farm has the hub's address and events."""
    return _farm(db)


def _farm(db: Session) -> dict:
    """The farm's signed webhook to the hub. The farm keeps a webhook's address to itself (it answers ********), so the
    hub remembers which one is its own and where it sent it. A new address (another public name, HUB_INTERNAL_URL) or
    more events than it was made with replaces it, with the same secret, so nothing arrives twice."""
    secret_key, own_key = "ophq_webhook_secret", "ophq_webhook"
    wurl, own, secret = farm_hook_url(db), setting(db, own_key) or {}, setting(db, secret_key)
    hooks = [h for h in farm().webhooks() if h.get("name") == FARM_HOOK]
    mine = next((h for h in hooks if h["id"] == own.get("id")), None)
    if (mine and secret and own.get("url") == wurl and mine.get("active", True)
            and set(mine.get("events") or []) == set(FARM_EVENTS)):
        return {"farm_webhook": "exists"}
    if not own:         # from before the hub remembered: all of them are its own, one for each time setup was run
        for h in hooks:
            farm().delete_webhook(h["id"])
    elif mine:
        farm().delete_webhook(mine["id"])
    if not secret:
        secret = secrets.token_hex(24)
        set_setting(db, secret_key, secret)
    made = farm().add_webhook(wurl, FARM_EVENTS, secret)
    set_setting(db, own_key, {"id": made.get("id"), "url": wurl})
    return {"farm_webhook": "updated" if mine or (hooks and not own) else "created"}


def _inventree() -> dict:
    inv = inventree()
    cats = {c["pathstring"]: c["pk"] for c in inv.categories()}
    for path in INV_CATEGORIES:
        if path in cats:
            continue
        parent = cats.get(path.rsplit("/", 1)[0]) if "/" in path else None
        cats[path] = inv.create_category(path.rsplit("/", 1)[-1], parent)["pk"]
    locs = {l["pathstring"]: l["pk"] for l in inv.locations()}
    for path in INV_LOCATIONS:
        if path in locs:
            continue
        parent = locs.get(path.rsplit("/", 1)[0]) if "/" in path else None
        locs[path] = inv.create_location(path.rsplit("/", 1)[-1], parent)["pk"]
    return {"categories": len(cats), "locations": len(locs)}
