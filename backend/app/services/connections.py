"""Per-team connected services. Each team stores its own URLs and credentials; teams may point at the same
instance (for example one InvenTree for two teams) or at their own. Secrets are encrypted with Fernet."""
import base64
import hashlib
import json
import threading
import time

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..tenant import current_team_id, unscoped

# Said first about a store that nobody has connected for real yet. The web page marks the same two (lib/preview.js).
PREVIEW = ("Preview: this connection was only tried with pretend shops so far, not with a real one. Start with one product, "
           "and look at your first orders in {} too. ")

# kind -> (label, config fields, secret fields, help)
KINDS = {
    "woo": ("WooCommerce store", ["url", "verify_tls"], ["key", "secret", "webhook_secret"],
            "Store URL plus a REST API key (WooCommerce > Settings > Advanced > REST API, read/write)."),
    "shopify": ("Shopify store", ["shop", "location_id"], ["client_id", "client_secret", "access_token", "webhook_secret"],
                PREVIEW.format("Shopify") + "The store's myshopify.com name, and the client ID and client secret of an app you made in your Shopify "
                "Dev Dashboard and installed on the store (scopes: read and write products, inventory, orders and "
                "merchant-managed fulfillments; read locations). A store with an older custom app can give its Admin "
                "API access token (shpat_...) and that app's API secret as the webhook secret instead. location_id is "
                "optional: the location that holds stock (the main location if empty)."),
    "etsy": ("Etsy shop", ["taxonomy_id", "shipping_profile_id", "return_policy_id", "readiness_state_id", "who_made",
                           "when_made"],
             ["keystring", "shared_secret", "webhook_secret"],
             PREVIEW.format("Etsy") + "The keystring and shared secret of your app at etsy.com/developers/your-apps (add the hub's Etsy "
             "callback address, shown below, as the app's redirect URI). Save, then use Connect Etsy to sign in "
             "to the shop. The rest are the defaults every listing needs: Etsy category (taxonomy id), shipping "
             "profile, return policy, processing time (readiness state), who made it (i_did) and when "
             "(made_to_order). The webhook secret is the signing secret (whsec_...) from Etsy's Webhook portal."),
    "dam": ("ResourceSpace DAM", ["url", "host", "user"], ["key"],
            "API user and its private key (ResourceSpace > My account > API key). Host is the public name the DAM expects."),
    "openprinthq": ("Farm", ["url", "public_url", "target_group", "verify_tls"],
                    ["api_key"],
                    "The farm's address and a key that may control it (Settings, Keys and other apps, Farm keys). "
                    "Jobs go to the printer group named in target_group, or else to printers of the model a file was "
                    "sliced for."),
    "inventree": ("InvenTree", ["url", "host", "public_url"], ["token"], "API token of a user with part and stock access."),
    "spoolman": ("Spoolman", ["url", "public_url"], [], "Spoolman base URL."),
    "manyfold": ("Manyfold", ["url", "public_url", "library_path"], ["client_id", "client_secret"],
                 "OAuth app credentials; library_path is the team library as Manyfold sees it."),
    "alerts": ("Other ways to get alerts", ["ntfy_url", "telegram_chat_id"], ["ntfy_token", "telegram_bot_token", "slack_webhook_url"],
               "The phone app is the normal way and needs nothing here. Alerts can also go to these. ntfy: the full topic URL (https://ntfy.sh/your-topic or your own server) "
               "and an access token if the topic is protected. Telegram: a bot token from @BotFather and your chat id. "
               "Slack: an incoming webhook URL. Fill in the ones you want; which alerts go where is under Settings, Alerts. The farm can send print events to "
               "services of its own too (Settings, Alerts, Print events to other services): use one of the two for each service, "
               "or you hear about every print twice."),
    "labelprinter": ("Label printers", ["printers"], [],
                     "Network label printers for spool and location labels. printers is a list: name, kind (brother_ql "
                     "or zpl), host, port (9100), model (QL-820NWB, ...), tape (62x29, 62, 62x100, 29x90, 29 or "
                     "39x90 for Brother; WxH in mm for ZPL) and dpi. The phone app prints on the ones you add here."),
    "ai_ollama": ("Local AI (Ollama)", ["url", "model"], ["api_key"],
                  "An Ollama server with a model that reads images, for example http://ollama.local:11434. "
                  "Pick the model from the list; it must fit the server's graphics card (gemma4:e4b fits 16 GB). "
                  "The API key is only for an Ollama behind a proxy that asks for one."),
    "ai_openai": ("OpenAI (ChatGPT)", ["model", "base_url"], ["api_key"],
                  "An OpenAI API key (platform.openai.com, API keys; a ChatGPT subscription does not include one). Pick "
                  "a model that reads images from the list. base_url is only for another OpenAI-compatible service."),
    "ai_anthropic": ("Anthropic (Claude)", ["model"], ["api_key"],
                     "An Anthropic API key (console.anthropic.com, API keys). Pick a Claude model from the list."),
    "ai_gemini": ("Google (Gemini)", ["model"], ["api_key"],
                  "A Gemini API key (aistudio.google.com, Get API key). Pick a Gemini 3 or newer model from the list. "
                  "Besides reading labels, it searches Google for the product behind a barcode or a label the phone "
                  "read; that needs a paid-tier key (Google includes 5,000 searches a month, then $14 per 1,000)."),
    "slicer": ("Slicer service", ["url"], ["token"],
               "Optional. Leave unset to use the hub's shared slicer. Set it to send this team's slices to its own "
               "slicer service (the hub's slicer, run by you on another machine) at this URL with its bearer token."),
}
BOOL_FIELDS = {"verify_tls"}


class NotConnected(RuntimeError):
    def __init__(self, kind: str):
        label = KINDS.get(kind, (kind,))[0]
        super().__init__(f"{label} is not connected for this team (Admin > Connections)")
        self.kind = kind


def _box(raw: str) -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(raw.encode()).digest()))


def _fernet() -> MultiFernet:
    """Locks with the key in use; opens what the key before it (HUB_CONNECTION_KEY_OLD) locked too."""
    old = settings().connection_key_old
    return MultiFernet([_box(_key()), *([_box(old)] if old and old != _key() else [])])


def _key() -> str:
    return settings().connection_key or ("hub-connections:" + settings().session_secret)


def renew_keys(c) -> int:
    """At start, with HUB_CONNECTION_KEY_OLD set: everything locked with the old key is locked with the new one, so
    the old key opens nothing any more. c is a database connection, inside the schema transaction."""
    if not settings().connection_key_old:
        return 0
    from sqlalchemy import text
    from .stores import ETSY_TOKENS
    new, both, done = _box(_key()), _fernet(), 0

    def renewed(tok):
        try:
            new.decrypt(tok.encode())
            return None                                      # it is the new key's already
        except InvalidToken:
            pass
        try:
            return both.rotate(tok.encode()).decode()
        except InvalidToken:
            return None                                      # neither key's: left as it is
    for table in ("connection", "craft_machine"):
        for rid, tok in c.execute(text(f"SELECT id, secrets_enc FROM {table} WHERE secrets_enc IS NOT NULL")).all():
            t = renewed(tok)
            if t:
                c.execute(text(f"UPDATE {table} SET secrets_enc = :t WHERE id = :id"), {"t": t, "id": rid})
                done += 1
    cast = "CAST(:t AS JSON)" if c.dialect.name == "postgresql" else ":t"
    for rid, val in c.execute(text("SELECT id, value FROM setting WHERE key = :k"), {"k": ETSY_TOKENS}).all():
        tok = json.loads(val) if isinstance(val, str) and val.startswith('"') else val
        t = renewed(tok) if isinstance(tok, str) else None
        if t:
            c.execute(text(f"UPDATE setting SET value = {cast} WHERE id = :id"), {"t": json.dumps(t), "id": rid})
            done += 1
    return done


def encrypt(d: dict) -> str:
    return _fernet().encrypt(json.dumps(d).encode()).decode()


def decrypt(tok: str | None) -> dict:
    if not tok:
        return {}
    try:
        return json.loads(_fernet().decrypt(tok.encode()))
    except (InvalidToken, ValueError):
        return {}


# ---------- lookup with a short cache (web and worker are separate processes) ----------

_cache: dict = {}
_lock = threading.Lock()
TTL = 20.0


def get(kind: str, team_id: int | None = None, required: bool = True) -> dict | None:
    """Config + secrets for the current team's connection, or None / NotConnected."""
    from ..db import SessionLocal
    from ..models import Connection
    tid = team_id or current_team_id()
    if not tid:
        if required:
            raise NotConnected(kind)
        return None
    key = (tid, kind)
    now = time.time()
    with _lock:
        hit = _cache.get(key)
    if hit and now - hit[0] < TTL:
        cfg = hit[1]
    else:
        s = SessionLocal()
        try:
            with unscoped():
                row = s.execute(select(Connection).where(Connection.team_id == tid, Connection.kind == kind)).scalar()
            cfg = None
            if row and row.enabled:
                cfg = {**(row.config or {}), **decrypt(row.secrets_enc), "_version": row.updated_at.isoformat() if row.updated_at else ""}
        finally:
            s.close()
        with _lock:
            _cache[key] = (now, cfg)
    if not cfg and required:
        raise NotConnected(kind)
    return cfg


def forget(team_id: int, kind: str | None = None):
    with _lock:
        for k in list(_cache):
            if k[0] == team_id and (kind is None or k[1] == kind):
                _cache.pop(k, None)


def is_connected(kind: str, team_id: int | None = None) -> bool:
    return bool(get(kind, team_id, required=False))


# ---------- editing ----------

def view(row) -> dict:
    label, cfields, sfields, help_ = KINDS[row.kind]
    sec = decrypt(row.secrets_enc)
    return {"kind": row.kind, "label": label, "help": help_, "enabled": row.enabled,
            "config": {f: (row.config or {}).get(f) for f in cfields},
            "secrets": {f: bool(sec.get(f)) for f in sfields},
            "last_test_ok": row.last_test_ok, "last_test_msg": row.last_test_msg,
            "last_test_at": row.last_test_at.isoformat() if row.last_test_at else None}


def empty_view(kind: str) -> dict:
    label, cfields, sfields, help_ = KINDS[kind]
    return {"kind": kind, "label": label, "help": help_, "enabled": False, "config": {f: None for f in cfields},
            "secrets": {f: False for f in sfields}, "last_test_ok": None, "last_test_msg": None, "last_test_at": None,
            "missing": True}


def save(db: Session, kind: str, config: dict | None, secrets: dict | None, enabled: bool | None = None):
    """Secrets: a value replaces, "" clears, a missing key keeps the stored one."""
    from ..models import Connection
    if kind not in KINDS:
        raise ValueError(f"unknown service {kind}")
    _, cfields, sfields, _ = KINDS[kind]
    row = db.execute(select(Connection).where(Connection.kind == kind)).scalar()
    if not row:
        from .installation import connect_allowed
        connect_allowed(kind, existing=False)
        row = Connection(kind=kind, config={}, enabled=True)
        db.add(row)
    cfg = dict(row.config or {})
    before = dict(cfg)
    for f in cfields:
        if config and f in config:
            v = config[f]
            if f in BOOL_FIELDS:
                v = bool(v) if v is not None else True
            elif f == "printers":
                if isinstance(v, str):
                    v = json.loads(v or "[]")
                if not isinstance(v, list):
                    raise ValueError("printers is a list of label printers")
                from .labels import validate_printer
                v = [{**validate_printer(x), "id": int(x.get("id") or i)} for i, x in enumerate(v, 1)]
            elif isinstance(v, str):
                v = v.strip().rstrip("/") if f.endswith("url") else v.strip()
            cfg[f] = v
    sec = decrypt(row.secrets_enc)
    if kind in ("woo", "shopify") and config:
        from . import stores
        if not stores.same_store(db, kind, stores.address(kind, before), stores.address(kind, cfg)):
            # The store before signs its notices with this secret, and its stock was kept in that place.
            sec.pop("webhook_secret", None)
            if cfg.get("location_id") and cfg.get("location_id") == before.get("location_id"):
                cfg["location_id"] = None
    row.config = cfg
    for f in sfields:
        if secrets and f in secrets:
            if secrets[f]:
                sec[f] = secrets[f]
            else:
                sec.pop(f, None)
    row.secrets_enc = encrypt(sec) if sec else None
    if enabled is not None:
        row.enabled = enabled
    row.last_test_ok = None
    row.last_test_msg = None
    db.flush()
    forget(row.team_id, kind)
    if kind == "openprinthq" and cfg.get("url"):
        from .installation import record_farm
        record_farm(db)
    return row


def env_seed() -> dict:
    """The single-team env configuration, used once to fill the first team's connections."""
    s = settings()
    out = {}
    if s.woo_key:
        out["woo"] = ({"url": s.woo_url, "verify_tls": s.woo_verify_tls},
                      {"key": s.woo_key, "secret": s.woo_secret, "webhook_secret": s.woo_webhook_secret})
    if s.rs_key:
        out["dam"] = ({"url": s.rs_url, "host": s.rs_host, "user": s.rs_user}, {"key": s.rs_key})
    if s.inventree_token:
        out["inventree"] = ({"url": s.inventree_url, "host": s.inventree_host, "public_url": s.inventree_public_url},
                            {"token": s.inventree_token})
    if s.spoolman_url:
        out["spoolman"] = ({"url": s.spoolman_url, "public_url": s.spoolman_public_url}, {})
    if s.manyfold_client_id:
        out["manyfold"] = ({"url": s.manyfold_url, "public_url": s.manyfold_public_url, "library_path": s.manyfold_library_path},
                           {"client_id": s.manyfold_client_id, "client_secret": s.manyfold_client_secret})
    return out


def test(kind: str) -> tuple[bool, str]:
    """Try the current team's connection. Returns (ok, message)."""
    from .. import clients
    from ..clients.base import ApiError
    if kind.startswith("ai_"):
        from .vision import test as ai_test
        return ai_test(kind)
    try:
        if kind == "woo":
            clients.woo().system_status()
            try:
                clients.woo().check_write()
            except ApiError as e:
                if e.status not in (401, 403):
                    raise
                return False, ("the key may read the store but not change it: in WooCommerce, Settings, Advanced, REST API, "
                               "set its permissions to Read/Write")
        elif kind in ("shopify", "etsy"):
            from .stores import test as store_test
            return store_test(kind)
        elif kind == "dam":
            clients.dam().fields()
        elif kind == "openprinthq":
            clients.openprinthq().ping()
        elif kind == "inventree":
            clients.inventree().info()
        elif kind == "spoolman":
            clients.spoolman().info()
        elif kind == "slicer":
            h = clients.slicer().health()
            if not h.get("ok"):
                return False, "the slicer answered but is not healthy"
            return True, "connected: " + ", ".join(f"{k} {v}" for k, v in (h.get("engines") or {}).items())
        elif kind == "labelprinter":
            from .labels import printers, probe
            ps = printers()
            if not ps:
                return False, "no label printers in the list"
            res = [(p["name"], *probe(p)) for p in ps]
            bad = [f"{n}: {m}" for n, ok, m in res if not ok]
            return (not bad), ("; ".join(bad) if bad else f"{len(res)} label printer(s) reachable")
        elif kind == "alerts":
            from .alerts import PHONE, send_test
            return send_test(only=PHONE)
        elif kind == "manyfold":
            if not clients.manyfold().healthy():
                return False, "Manyfold did not answer"
        return True, "connected"
    except NotConnected as e:
        return False, str(e)
    except Exception as e:  # noqa: BLE001
        return False, f"{type(e).__name__}: {getattr(e, 'message', e)}"[:400]
