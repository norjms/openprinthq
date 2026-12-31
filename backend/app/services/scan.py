"""What a scanned code is (mobile control, 2026-10-23).

Codes are case-insensitive: S<spool id> (farm library spool), L<6 Crockford base32> (a location: storage, dry box,
printer, AMS unit, AMS slot, external holder), P<product id>, O<order id>. A full label link
(https://<hub>/l/<code>) is read the same way. Anything else that looks like a UPC/EAN goes to the barcode
lookup (kind "barcode").
"""
import re
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import spool_library as lib

LOC_KINDS = {"printer": "printer", "ams": "ams", "ams_slot": "ams_slot", "external": "external"}
CROCKFORD = re.compile(r"^L[0-9A-HJKMNP-TV-Z]{6}$")


def normalize(code: str) -> str:
    c = (code or "").strip()
    m = re.search(r"/l/([^/?#\s]+)", c)
    if m:
        c = m.group(1)
    return c.strip()


def kind_of(code: str) -> str:
    from .barcodes import looks_like_barcode
    c = normalize(code)
    u = c.upper()
    if looks_like_barcode(c):
        return "barcode"
    if re.fullmatch(r"S\d{1,9}", u):
        return "spool"
    if len(u) == 7 and u[0] == "L":
        return "location"
    if re.fullmatch(r"P\d{1,9}", u):
        return "product"
    if re.fullmatch(r"O\d{1,9}", u):
        return "order"
    return "unknown"


def _mini_spool(a: dict | None) -> dict | None:
    if not a or a.get("spool_id") is None:
        return None
    return {"id": a["spool_id"], "code": f"S{a['spool_id']}", "material": a.get("material"), "color_hex": a.get("color"),
            "vendor": a.get("brand"), "name": a.get("name"), "remaining_g": a.get("remaining_g"),
            "extruder_index": a.get("extruder_index"), "slicer_preset": a.get("slicer_preset_name")}


def own_code(db: Session, code: str):
    """The row of a code someone already had and taught the hub, or None."""
    from ..models import OwnCode
    return db.execute(select(OwnCode).where(OwnCode.code == (code or "").strip()[:500])).scalar()


def tagged_spool(db: Session, code: str) -> int | None:
    """The spool that carries the NFC tag "NFC:<number>": one the hub, a printer or a reader linked to it before."""
    uid = re.sub(r"[^0-9A-F]", "", (code or "").strip().upper()[4:])
    if not (code or "").strip().upper().startswith("NFC:") or len(uid) < 8 or not lib.farm_library():
        return None
    for s in lib._call(lib._ophq().lib_spools):
        tags = [s.get("tag_uid"), *(s.get("tag_uids") or [])]
        # An AMS writes a Bambu tag's four bytes with four more behind them.
        if any(t and (t.upper() == uid or (len(uid) == 8 and len(t) == 16 and t.upper().startswith(uid))) for t in tags):
            return int(s["id"])
    return None


def learn(db: Session, code: str, spool_id: int | None, filament_id: int | None, actor: str | None = None,
          location_code: str | None = None):
    """Remember that `code` stands for a spool, a filament or a place. ValueError says why it can't."""
    from ..models import OwnCode
    c = (code or "").strip()
    if sum(x is not None for x in (spool_id, filament_id, location_code)) != 1:
        raise ValueError("Choose one spool, one filament or one place")
    if kind_of(c) != "unknown":
        raise ValueError("That is one of the hub's own codes or a product barcode, so it already means something")
    if location_code is not None:
        if kind_of(location_code) != "location":
            raise ValueError("That is not the code of a place")
        held = tagged_spool(db, c)
        if held is not None:
            raise ValueError(f"That tag is on spool S{held}. Use another tag for the place")
        location_code = normalize(location_code).upper()
        title = lib.location_by_code(location_code).get("name") or location_code
    elif spool_id is not None:
        s = lib.get_spool(db, spool_id)
        title = " ".join(x for x in [s.get("vendor"), s.get("material"), s.get("name")] if x) + f", spool S{spool_id}"
    else:
        f = next((x for x in lib.library_filaments(db) if x.get("id") == filament_id), None)
        if not f:
            raise ValueError("That filament isn't in the library any more")
        title = " ".join(x for x in [f.get("vendor"), f.get("material"), f.get("name")] if x)
    row = own_code(db, c)
    if not row:
        row = OwnCode(code=c[:500])
        db.add(row)
    row.spool_id, row.filament_id, row.location_code = spool_id, filament_id, location_code
    row.title, row.created_by, row.created_at = title[:300], actor, datetime.now(timezone.utc)
    db.flush()
    return row


def _filament_code(db: Session, c: str, filament_id: int) -> dict:
    """A code on a swatch: the filament, in the shape a known barcode has, with the spools there are of it."""
    f = next((x for x in lib.library_filaments(db) if x.get("id") == filament_id), None)
    if not f:
        return {"kind": "unknown", "code": c, "title": "Unknown code", "actions": ["link"],
                "subtitle": "It stood for a filament that isn't in the library any more"}
    spools = [lib.spool_summary(s) for s in lib.list_spools(db) if s.get("filament_id") == filament_id]
    grams = sum(s.get("remaining_g") or 0 for s in spools)
    return {"kind": "barcode", "code": c, "title": " ".join(x for x in [f.get("vendor"), f.get("material"), f.get("name")] if x),
            "subtitle": f"{len(spools)} spool{'' if len(spools) == 1 else 's'}, {round(grams)} g" if spools else "None in stock",
            "lookup": {"barcode": c, "source": "learned", "match": f, "product": None, "candidates": []},
            "spools": spools, "actions": ["new_spool"]}


def resolve(db: Session, code: str) -> dict:
    mine = own_code(db, code)
    if mine and mine.filament_id is not None:
        return _filament_code(db, mine.code, mine.filament_id)
    if mine:
        c = mine.location_code or f"S{mine.spool_id}"
    else:
        held = tagged_spool(db, code)
        c = f"S{held}" if held is not None else normalize(code)
    kind = kind_of(c)
    u = c.upper()
    out = {"kind": kind, "code": u if kind != "barcode" else c, "title": None, "subtitle": None, "actions": []}
    if kind == "barcode":
        from .barcodes import lookup
        r = lookup(db, c)
        m = r.get("match")
        out.update({"title": (" ".join(x for x in [m.get("vendor"), m.get("material"), m.get("name")] if x) if m else
                              (r.get("product") or {}).get("title")) or f"Barcode {c}",
                    "subtitle": {"learned": "Known filament", "upc": "Product found online", "none": "Unknown barcode"}[r["source"]],
                    "lookup": r, "actions": ["new_spool", "learn"] if not m else ["new_spool"]})
        return out
    if kind == "spool":
        try:
            s = lib.get_spool(db, int(u[1:]))
            gone = mine and lib.older_than_spool(mine.created_at, s)
        except lib.LibraryError as e:
            if e.status != 404 or not mine:
                raise
            gone = True
        if gone:
            held = tagged_spool(db, code)
            if held is not None:
                return resolve(db, f"S{held}")
            return {"kind": "unknown", "code": mine.code, "title": "Unknown code", "actions": ["link"],
                    "subtitle": "It stood for a spool that was deleted"}
        out.update({"title": " ".join(x for x in [s.get("material"), s.get("name")] if x) or f"Spool {u}",
                    "subtitle": " - ".join(x for x in [s.get("vendor"), f"{round(s.get('remaining_g') or 0)} g left",
                                                       (s.get("assigned") or {}).get("slot_label") and
                                                       f"{s['assigned']['printer']} {s['assigned']['slot_label']}"
                                                       or s.get("location")] if x),
                    "spool": s,
                    "actions": (["open"] if s.get("sealed") else []) + ["details", "use", "move", "assign"] + (["unassign"] if s.get("assigned") else [])
                    + ["label", "archive"]})
        return out
    if kind == "location":
        try:
            loc = lib.location_by_code(u)
        except lib.LibraryError as e:
            if e.status != 404 or not mine:
                raise
            return {"kind": "unknown", "code": mine.code, "title": "Unknown code", "actions": ["link"],
                    "subtitle": "It stood for a place that was deleted"}
        ids = list(loc.get("spools") or [])
        if ids:
            try:
                byid = {s["id"]: lib.spool_summary(s) for s in lib.list_spools(db)}
                loc["spools"] = [byid.get(i) or {"id": i, "code": f"S{i}"} for i in ids]
            except lib.LibraryError:
                loc["spools"] = [{"id": i, "code": f"S{i}"} for i in ids]
        lk = loc.get("kind") or "storage"
        out["kind"] = LOC_KINDS.get(lk, "location")
        out.update({"title": loc.get("name"), "location": loc,
                    "subtitle": {"printer": "Printer", "ams": "AMS unit", "ams_slot": "AMS slot",
                                 "external": "External holder", "drybox": "Dry box", "storage": "Storage"}.get(lk, lk.title())})
        if lk in ("ams_slot", "external") and loc.get("printer_id") is not None:
            slot = {"printer": loc.get("printer_name"), "printer_id": loc.get("printer_id"), "ams_id": loc.get("ams_id"),
                    "tray_id": loc.get("tray_id"), "label": None, "extruders": [], "fixed": None, "loaded": None}
            try:
                ld = lib._call(lib._ophq().loaded, int(loc["printer_id"]))
                hit = next((x for x in ld.get("slots") or [] if x.get("ams_id") == loc.get("ams_id")
                            and x.get("tray_id") == (loc.get("tray_id") or 0)), None)
                if hit:
                    slot.update({"label": hit.get("label"), "extruders": hit.get("extruders") or [], "fixed": hit.get("fixed"),
                                 "loaded": _mini_spool(hit.get("assignment")), "live": hit.get("live")})
            except lib.LibraryError:
                pass
            if not slot["label"] or slot["loaded"] is None:
                # The printer is offline or its paths have no row for this slot: name it the engine's way and find
                # what is installed from the slot assignments.
                try:
                    c = lib._ophq()
                    pr = next((x for x in c._printers_raw() if x.get("id") == loc.get("printer_id")), {})
                    slot["label"] = slot["label"] or lib.slot_label(loc.get("ams_id"), loc.get("tray_id"), int(pr.get("nozzle_count") or 1),
                                                                    lib.toolheads(pr), lib.has_rack(pr))
                    if slot["loaded"] is None:
                        a = next((x for x in c.lib_assignments() if x.get("printer_id") == loc.get("printer_id")
                                  and x.get("ams_id") == loc.get("ams_id")
                                  and x.get("tray_id") == (loc.get("tray_id") or 0)), None)
                        if a:
                            s = lib.get_spool(db, int(a["spoolman_spool_id"]))
                            slot["loaded"] = {**lib.spool_summary(s), "extruder_index": a.get("extruder_index")}
                except Exception:  # noqa: BLE001
                    slot["label"] = slot["label"] or lib.slot_label(loc.get("ams_id"), loc.get("tray_id"))
            out["slot"] = slot
            out["subtitle"] = f"{loc.get('printer_name') or 'Printer'} - {slot.get('label') or out['subtitle']}"
            out["actions"] = ["assign"] + (["unassign"] if slot.get("loaded") else []) + ["details", "label"]
        elif lk == "printer":
            out["printer"] = {"id": loc.get("printer_id"), "name": loc.get("printer_name") or loc.get("name")}
            out["actions"] = ["details", "label"]
        else:
            out["actions"] = ["details", "move_here", "label"]
        return out
    if kind == "product":
        from ..models import Product
        pr = db.get(Product, int(u[1:]))
        if not pr:
            out.update({"kind": "unknown", "title": f"No product {u}"})
            return out
        out.update({"title": pr.title, "subtitle": f"Product {pr.sku}" + (" - live" if pr.live else ""),
                    "product": {"id": pr.id, "sku": pr.sku, "title": pr.title, "live": pr.live, "price": pr.price,
                                "model_id": pr.model_id},
                    "actions": ["details", "live", "push"]})
        return out
    if kind == "order":
        from ..models import Order
        o = db.get(Order, int(u[1:]))
        if not o:
            out.update({"kind": "unknown", "title": f"No order {u}"})
            return out
        out.update({"title": f"Order {o.number}", "subtitle": " - ".join(x for x in [o.customer, o.status] if x),
                    "order": {"id": o.id, "number": o.number, "status": o.status, "customer": o.customer,
                              "lines": [{"sku": ln.sku, "name": ln.name, "qty": ln.qty} for ln in o.lines]},
                    "actions": ["details", "status"]})
        return out
    out.update({"title": "Unknown code", "code": (code or "").strip()[:500], "actions": ["link"],
                "subtitle": "Choose the spool, filament or place it is on, and the hub knows it from then on"})
    return out


def public_summary(code: str) -> dict:
    """For the public /l/ page when nobody is signed in: just what kind of thing it is and a short name."""
    c = normalize(code)
    k = kind_of(c)
    names = {"spool": "Filament spool", "location": "Storage or printer location", "product": "Product",
             "order": "Order", "barcode": "Product barcode", "unknown": "OpenPrintHQ code"}
    return {"kind": k, "code": c.upper() if k != "barcode" else c, "title": f"{names[k]} {c.upper()}"
            if k in ("spool", "product", "order", "location") else names[k]}
