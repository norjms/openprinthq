"""Fills a throwaway hub with the demo's example shop: models, products, stores, orders, quotes, stock, slices, prints,
maintenance and people. Everything in it is invented, or openly licensed (seed/open-models/ATTRIBUTION.md).

Run in backend/ with the hub's Python and environment on an empty database, with the farm (seed_engine.py, the control
plane) running:  python /path/to/demo/tools/seed_hub.py <work dir>
SPDX-License-Identifier: AGPL-3.0-or-later"""
import base64
import hashlib
import json
import random
import shutil
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, ".")
from sqlalchemy import select, text  # noqa: E402

from app import models as M  # noqa: E402
from app.config import settings  # noqa: E402
from app.db import init_db, session_scope  # noqa: E402
from app.kv import set_setting  # noqa: E402
from app.services import connections, images, licensing, slicing  # noqa: E402
from app.services.importer import library_folder, slugify  # noqa: E402
from app.tenant import use_team  # noqa: E402

HERE = Path(__file__).resolve().parent
SEED = HERE.parent / "seed"
WORK = Path(sys.argv[1])
CAT = json.loads((SEED / "catalog.json").read_text())
FIL = json.loads((SEED / "filaments.json").read_text())["filaments"]
ENGINE = json.loads((WORK / "engine.json").read_text())
FARM_KEY = json.loads((WORK / "farmkey.json").read_text())["token"]
R = random.Random(20261222)
NOW = datetime.now(timezone.utc).replace(microsecond=0)
ago = lambda **k: NOW - timedelta(**k)  # noqa: E731
SHOP = "Pebblefork Prints"

# Customers that don't exist, with surnames made up for the demo.
CUSTOMERS = ["Juniper Ashlocke", "Theo Marrowby", "Wren Hollisfen", "Marlow Quillfeather", "Tamsin Brackenholt", "Otis Fennimarsh", "Hazel Thornwick-Lune", "Rowan Peverlane",
             "Clementine Dovemere", "Silas Umberfold", "Poppy Larkhollow", "Ezra Windlemoor", "Fern Castlebrook-Oye", "Jasper Kettlewyn", "Ivy Merribank", "Linus Oakhamper", "Maple Street Cafe (example)",
             "Briar Stonewhistle", "Nico Farrowgate", "Opal Whitterby", "Casper Mosslingham", "Willa Pinecroft-Yun", "Hugo Tarnbell", "Daphne Rushwater", "Milo Greyfeather", "Saffron Eddlestowe", "Arlo Birchwhim", "Lark Sundersby",
             "Beckett Nettlefold", "Odette Marshwillow", "Finn Copperlea", "Tilda Harrowmere", "Bram Lanternby", "Sage Whimbrel", "Quincy Applethwaite", "Nell Underbough"]
PEOPLE = [("visitor", "Demo visitor", "owner"), ("robin", "Robin Example", "admin"), ("casey", "Casey Example", "member"), ("jordan", "Jordan Example", "member"), ("print-room", "Print room tablet", "viewer")]
PROFILES = [  # name, engine, preset, tools, slots, rate, bed, default
    ("H2D", "orca", "Bambu Lab H2D 0.4 nozzle", 2, 5, 0.85, True), ("H3C", "orca", "Bambu Lab H3C 0.4 nozzle", 1, 4, 0.60, False), ("H2C", "orca", "Bambu Lab H2C 0.4 nozzle", 2, 5, 0.95, False),
    ("P3C", "orca", "Bambu Lab P3C 0.4 nozzle", 1, 4, 0.55, False), ("U1", "orca", "Snapmaker U1 (0.4 nozzle)", 4, 4, 0.50, False), ("MK4S", "prusa", "Original Prusa MK4S 0.4 nozzle", 1, 1, 0.45, False)]


def sku(p):
    return "PF-" + "".join(w[0] for w in p["slug"].split("-")).upper() + f"{CAT['products'].index(p) + 1:02d}"


def stats_for(p, prof, copies=1, slow=1.0):
    secs = int(sum(p["minutes"]) * 60 * slow)
    grams = round(sum(p["grams"]), 1)
    two = [g for g in p["grams"]] if p["slug"] == "benchy" else [grams]
    return {"time_s": secs, "grams": grams, "per_unit_g": grams, "copies": copies, "plates": len(p["plates"]), "tower_g": 0, "material": p["material"], "process": "0.20mm Standard", "warnings": [],
            "tools": [{"slot": i + 1, "grams": g, "per_unit_g": g, "material": p["material"], "color": p["colors"][min(i, len(p["colors"]) - 1)][1]} for i, g in enumerate(two)]}


def main():
    init_db()
    data = Path(settings().data_dir)
    with session_scope() as db, use_team(1):
        db.info["team_id"] = 1
        team = db.get(M.Team, 1)
        team.name, team.slug, team.personal = SHOP, "pebblefork-prints", False
        inst = db.get(M.Installation, 1) or M.Installation(id=1)
        inst.farm, inst.farm_source, inst.setup_completed_at, inst.setup_token_hash, inst.crafts, inst.apps, inst.created_at = "openprinthq", "setup", ago(days=210), None, ["laser"], [], ago(days=210)
        db.add(inst)
        for i, (uname, name, role) in enumerate(PEOPLE):
            u = M.User(sub=f"demo-{uname}", email=f"{uname}@pebblefork.example", username=uname, name=name, platform_admin=role == "owner", last_team_id=1, created_at=ago(days=210 - 30 * i), last_login_at=ago(hours=3 + 11 * i), prefs={})
            db.add(u)
            db.flush()
            db.add(M.Membership(team_id=1, user_id=u.id, role=role, created_at=ago(days=210 - 30 * i)))

        # Connected services: made-up addresses that lead nowhere, no secrets (the farm's is this run's throwaway one).
        def conn(kind, config, secrets=None, msg="Connected"):
            db.add(M.Connection(kind=kind, config=config, secrets_enc=connections.encrypt(secrets or {}), enabled=True, last_test_ok=True, last_test_msg=msg, last_test_at=ago(minutes=17)))
        conn("openprinthq", {"url": "http://127.0.0.1:8081", "public_url": "/apps/farm", "target_group": None, "verify_tls": True}, {"api_key": FARM_KEY}, "6 printers")
        conn("woo", {"url": "https://shop.pebblefork.example", "verify_tls": True}, {"key": "demo", "secret": "demo", "webhook_secret": "demo"}, "WooCommerce 10.4, 17 products")
        conn("shopify", {"shop": "pebblefork-demo.myshopify.example", "location_id": None}, {"client_id": "demo", "client_secret": "demo", "webhook_secret": "demo"}, "Pebblefork Prints (demo)")
        conn("etsy", {"taxonomy_id": "1", "shipping_profile_id": "1", "return_policy_id": "1", "readiness_state_id": "1", "who_made": "i_did", "when_made": "made_to_order"}, {"keystring": "demo", "shared_secret": "demo", "webhook_secret": "demo"}, "PebbleforkDemo")
        conn("inventree", {"url": "https://parts.pebblefork.example", "host": None, "public_url": None}, {"token": "demo"}, "InvenTree 1.3, 21 parts")
        for k, v in {"timezone": "America/New_York", "printer_hourly_rate": 0.6, "material_prices": {"PLA": 21, "PETG": 24, "ABS": 25, "ASA": 29, "TPU": 32}, "plate_checks": True, "order_routing": "hub", "ship_within_days": 4, "turnaround_minutes": 12, "stagger_minutes": 3, "slice_auto_approve_clean": True,
                     "etsy_tokens": connections.encrypt({"refresh_token": "demo"}), "etsy_shop": {"shop_id": 1, "shop_name": "PebbleforkDemo"}, "farm_synced_at": ago(seconds=50).isoformat()}.items():
            set_setting(db, k, v)

        # Stock: spools as the farm's library has them, and the parts.
        sid = 0
        fil_by = {}
        for f in FIL:
            db.add(M.FilamentCatalog(filament_id=f["id"], vendor=f["vendor"], name=f["name"], material=f["material"], color_hex="#" + f["hex"], weight_g=f["weight"], price=f["price"], url=f.get("url")))
            fil_by.setdefault(f["material"], []).append(f)
            for s in f["spools"]:
                sid += 1
                db.add(M.SpoolCache(spool_id=sid, filament_id=f["id"], vendor=f["vendor"], name=f["name"], material=f["material"], color_hex="#" + f["hex"], remaining_g=max(0, f["weight"] - s["used"]), spool_weight_g=f["spool_weight"], location=s["location"], updated_at=ago(minutes=9)))
        part_ids = {}
        for i, p in enumerate(CAT["parts"], 1):
            part_ids[p["ipn"]] = i
            db.add(M.PartCache(inventree_part_id=i, name=p["name"], ipn=p["ipn"], category=p["category"], units=p.get("units") or "pcs", in_stock=p["stock"], minimum_stock=p["minimum"], on_order=p["pack"] if p["stock"] < p["minimum"] and i % 2 else 0,
                               suppliers=[{"name": "Example Fasteners Co." if p["category"] != "Packaging" else "Example Box Supply", "sku": f"EX-{p['ipn']}", "link": None, "pack_qty": p["pack"], "price": round(p["price"] * p["pack"], 2)}], updated_at=ago(minutes=9)))

        # Printers as the hub slices for them, and the plates.
        plates = [M.BuildPlate(name="Textured PEI", maker="Bambu Lab", surface="textured_pei", slicer_type="Textured PEI Plate", bambu_marker=True, materials=["PLA", "PETG", "ABS", "ASA", "TPU"]),
                  M.BuildPlate(name="Smooth PEI", maker="Bambu Lab", surface="smooth_pei", slicer_type="High Temp Plate", bambu_marker=True, materials=["PLA", "ABS", "ASA"]),
                  M.BuildPlate(name="Satin sheet", maker="Prusa", surface="satin_pei", slicer_type="Textured PEI Plate", materials=["PLA", "PETG"])]
        db.add_all(plates)
        db.flush()
        profs = {}
        for name, engine, preset, tools, slots, rate, dflt in PROFILES:
            x = M.PrinterProfile(name=name, farm_printer=name, engine=engine, machine_preset=preset, tools=[{"slot": i + 1, "nozzle": 0.4, "flow": "standard", "material": None, "color": None, "preset": None} for i in range(tools)], dispatch="farm", hourly_rate=rate, filament_slots=slots,
                                 bed_type="Textured PEI Plate", installed_plate_id=plates[2 if name == "MK4S" else 0].id, process_preset="0.20mm Standard" if engine == "orca" else "0.20mm SPEED", is_default=dflt, active=True, created_at=ago(days=200))
            db.add(x)
            profs[name] = x
        db.flush()

        # Models, their pictures, files, licenses, products and slices.
        cats, designers, prods, results = {}, {}, {}, {}
        own = M.Designer(name=SHOP, slug="pebblefork-prints", platform="own", notes="Our own designs, drawn for this demo.")
        db.add(own)
        db.flush()
        for i, p in enumerate(CAT["products"]):
            if p["category"] not in cats:
                cats[p["category"]] = M.Category(name=p["category"], slug=slugify(p["category"]), sort=len(cats))
                db.add(cats[p["category"]])
            dz = own
            if p.get("designer"):
                dz = designers.get(p["designer"][0])
                if not dz:
                    dz = designers[p["designer"][0]] = M.Designer(name=p["designer"][0], slug=slugify(p["designer"][0]), url=p["designer"][1], platform="github", always_credit=True)
                    db.add(dz)
            db.flush()
            made = ago(days=190 - i * 10)
            m = M.Model(code=f"PF-{i + 1:04d}", name=p["name"], slug=slugify(f"pf-{i + 1:04d}-{p['name']}"), category_id=cats[p["category"]].id, designer_id=dz.id, source="own" if dz is own else "other", source_url=p.get("source"), source_platform=None if dz is own else "github",
                        summary=p["summary"], description=p["summary"] + "\n\nPrinted to order in the workshop on six printers, checked by hand and packed flat where it can be." + ("" if dz is own else f"\n\nDesigned by {dz.name} and shared under {p['license'][1]}. Source: {p['source']}"),
                        print_settings={"layer_height": "0.2 mm", "walls": "3", "infill": "15%", "supports": "No"}, tags=p["tags"], status="ready", favorite=i in (0, 4, 12), colors_needed=2 if p["slug"] == "benchy" else 1, created_at=made, updated_at=ago(days=2 + i), published_at=made + timedelta(days=2),
                        inspect={"size_mm": None, "inspected_at": made.isoformat()})
            licensing.apply(m, (p.get("license") or ["OWN"])[0])
            m.license_checked_at = ago(days=4)
            if p.get("license"):
                m.license_note = p["license"][1]
            db.add(m)
            db.flush()
            m.category = cats[p["category"]]
            m.library_rel = library_folder(m)
            if p.get("license"):
                db.add(M.LicenseEvidence(model_id=m.id, kind="note", source_url=p["source"], license_code=p["license"][0], license_raw=p["license"][1], license_text=f"{p['license'][1]}. See the license file in the source repository.", note="Read at the source repository when the model was added", captured_at=made))
            pics = [f"{p['slug']}.jpg", f"{p['slug']}-2.jpg"] + [f"{p['slug']}-plate-{k + 1}.jpg" for k in range(len(p["plates"]))]
            img = {}
            for k, fn in enumerate(pics):
                meta = images.store(SEED / "models" / fn)
                if any(x.sha256 == meta["sha256"] for x in img.values()):
                    continue                      # two plates that look alike
                x = M.Image(model_id=m.id, filename=fn, role="hero" if k == 0 else ("gallery" if k == 1 else "detail"), sort=10 * (k + 1), caption=None if k < 2 else f"Plate {k - 1}", for_web=k < 2, created_at=made, **{q: meta[q] for q in ("sha256", "width", "height", "bytes", "store_rel")})
                db.add(x)
                db.flush()
                img[k] = x
            ef = ENGINE["files"][p["slug"]]
            files = []
            stl = SEED / "models" / f"{p['slug']}.stl"
            if stl.exists():
                b = stl.read_bytes()
                files.append(M.ModelFile(model_id=m.id, sha256=hashlib.sha256(b).hexdigest(), filename=f"{p['name']}.stl", kind="stl", bytes=len(b), created_at=made))
            sliced = M.ModelFile(model_id=m.id, sha256=hashlib.sha256(("sliced" + p["slug"]).encode()).hexdigest(), filename=ef["name"], kind="3mf_sliced", bytes=180000 + 9000 * i, slicer="Orca", printer="Bambu Lab H2D", plates=len(p["plates"]), print_seconds=sum(p["minutes"]) * 60,
                                 filament=[{"slot": 1, "type": p["material"], "color": p["colors"][0][1], "grams": sum(p["grams"])}], settings={"printer_profile_id": profs["H2D"].id}, farm_file_ref=str(ef["id"]), farm_kind="openprinthq", is_print_file=True, created_at=made)
            files.append(sliced)
            db.add_all(files)
            db.flush()
            live = p["slug"] not in ("voron-spool-holder", "lcd-cover")
            prod = M.Product(model_id=m.id, sku=sku(p), title=p["name"], price=p["price"], sale_price=round(p["price"] * 0.85, 2) if p["slug"] in ("lamp-shade", "gear-set") else None, short_description=p["summary"], description=m.description, weight_g=round(sum(p["grams"]) * 1.05 + 20), color_mode="options", target_buffer=4, stock_cap=12,
                             live=live, woo_product_id=410 + i, woo_status="publish" if live else "draft", woo_synced_at=ago(minutes=21), created_at=made, updated_at=ago(days=2))
            db.add(prod)
            db.flush()
            vs = []
            for k, (cn, hx) in enumerate(p["colors"]):
                off = lambda f: sum((int(f["hex"][q:q + 2], 16) - int(hx[1 + q:3 + q], 16)) ** 2 for q in (0, 2, 4)) ** 0.5  # noqa: E731, B023
                near = min((f for f in fil_by[p["material"]] if f["spools"]), key=off)
                if off(near) > 12 or near["color"] != cn:
                    raise SystemExit(f"No {p['material']} filament in seed/filaments.json is {cn} {hx}: the nearest is {near['name']} #{near['hex']}. Add one, or the shopping list sends people to the wrong color.")
                v = M.Variant(product_id=prod.id, sku=f"{prod.sku}-{''.join(w[0] for w in cn.split()).upper()}{k + 1}", color_name=cn, color_hex=hx, material=p["material"], spoolman_filament_id=near["id"], price=p["price"], sort=k, image_id=img[0].id if k == 0 else None, woo_variation_id=5000 + 10 * i + k)
                db.add(v)
                vs.append(v)
            for k, g in enumerate(p["grams"] if p["slug"] == "benchy" else [sum(p["grams"])]):
                db.add(M.BomFilament(product_id=prod.id, slot=k + 1, label="Hull" if p["slug"] == "benchy" and not k else ("Cabin" if k else "Body"), follows_variant=k == 0, material=p["material"], color_name=None if k == 0 else p["colors"][1][0], color_hex=None if k == 0 else p["colors"][1][1], spoolman_filament_id=None if k == 0 else vs[1].spoolman_filament_id, grams=g, waste_pct=4))
            box = "BOX-L" if p["price"] >= 28 else "BOX-M" if p["price"] >= 15 else "BOX-S"
            for ipn, q in p["parts"] + [[box, 1], ["WRAP", 1]]:
                pc = next(x for x in CAT["parts"] if x["ipn"] == ipn)
                db.add(M.BomPart(product_id=prod.id, inventree_part_id=part_ids[ipn], name=pc["name"], qty=q, note="Packing" if pc["category"] == "Packaging" else None))
            db.flush()
            prod.woo_stock_pushed = {str(v.id): R.randint(2, 12) for v in vs}
            for ch in ("shopify", "etsy"):
                if ch == "etsy" and p["category"] in ("Printer parts", "Workshop"):
                    continue
                db.add(M.StoreListing(product_id=prod.id, channel=ch, ext_id=f"gid://shopify/Product/{900100 + i}" if ch == "shopify" else str(1700100 + i), status="active" if live else "draft", stock_pushed=dict(prod.woo_stock_pushed), synced_at=ago(minutes=24)))
            prods[p["slug"]] = (p, m, prod, vs, sliced)
            # slices: most approved on several printers, a few waiting for a look, one failed, one out of date
            for j, (pn, prof) in enumerate(profs.items()):
                if j and (i + j) % 3 == 0:
                    continue
                slow = {"H2D": 1.0, "H3C": 1.04, "H2C": 1.02, "P3C": 1.1, "U1": 1.12, "MK4S": 1.3}[pn]
                st = stats_for(p, prof, slow=slow)
                state = "approved"
                if (p["slug"], pn) in (("twist-vase", "H2C"), ("wall-hook", "P3C"), ("headphone-stand", "U1"), ("keychain-tag", "MK4S")):
                    state = "review"
                elif (p["slug"], pn) == ("lamp-shade", "MK4S"):
                    state = "failed"
                elif (p["slug"], pn) == ("einsy-case", "H3C"):
                    state = "stale"
                f_id = [sliced.id] if state != "failed" else []
                r = M.SliceResult(model_id=m.id, profile_id=prof.id, state=state, engine=prof.engine, engine_version="2.6.0" if prof.engine == "orca" else "2.9.4", orientation={"mode": "as_is"}, stats=st if state != "failed" else {}, file_ids=f_id, approved_file_ids=f_id if state in ("approved", "stale") else [], approved_stats=st if state in ("approved", "stale") else {},
                                  previews=[f"preview_plate_{k + 1}.png" for k in range(len(p["plates"]))] if state != "failed" else [], problems=[{"code": "warning", "msg": "Tall and narrow: consider a brim"}] if state == "review" and p["slug"] == "headphone-stand" else [],
                                  error="The model is taller than this printer allows with the chosen settings (example)" if state == "failed" else None, requested_by="Robin Example", sliced_at=ago(days=3 + i, hours=j), approved_at=ago(days=2 + i) if state in ("approved", "stale") else None, approved_by="Robin Example" if state in ("approved", "stale") else None)
                db.add(r)
                db.flush()
                results[(p["slug"], pn)] = r
                if r.previews:
                    from PIL import Image as PI
                    d = data / "slice-previews" / str(r.id)
                    d.mkdir(parents=True, exist_ok=True)
                    for k, n in enumerate(r.previews):
                        src = WORK / "png" / f"{p['slug']}-{k + 1}.png"
                        if not src.exists():
                            src.parent.mkdir(exist_ok=True)
                            PI.open(SEED / "models" / f"{p['slug']}-plate-{k + 1}.jpg").convert("RGB").resize((512, 384)).quantize(96).save(src, optimize=True)
                        shutil.copy(src, d / n)
            for msg, when in (("Created", made), ("License checked: " + licensing.info(m.license_code)["label"], made + timedelta(minutes=4)), ("Sliced for H2D and approved", made + timedelta(days=1)), ("Set live on 3 stores" if live else "Saved as a draft", made + timedelta(days=2))):
                db.add(M.Event(ref=f"model:{m.id}", message=msg, actor="Robin Example", created_at=when))
        db.flush()

        # A paid membership whose license is about to run out, for the Licenses page.
        ex = M.Designer(name="Example Studio", slug="example-studio", platform="other", url=None, notes="An invented designer, to show how commercial memberships are tracked.")
        db.add(ex)
        db.flush()
        db.add(M.LicenseGrant(designer_id=ex.id, name="Commercial membership (example)", kind="membership", starts_on=date.today() - timedelta(days=350), expires_on=date.today() + timedelta(days=12), auto_renews=False, terms="Prints may be sold while the membership is active."))

        # A commercial license bought once: it covers everything the designer sells and has no end date.
        dp = M.Designer(name="Deltaprints", slug="deltaprints", platform="other", url=None)
        db.add(dp)
        db.flush()
        db.add(M.LicenseGrant(designer_id=dp.id, name="Deltaprints commercial license", kind="purchase", covers_all=True, starts_on=date.today() - timedelta(days=40), expires_on=None, auto_renews=False, terms="A one-time purchase. Prints of Deltaprints designs may be sold. The files themselves may not be shared or resold."))

        # The farm's queue, as the hub mirrors it, then the finished prints behind the reports.
        from app.services import farm
        db.commit()
        farm.sync(db)
        jobs = {}
        for fj in db.execute(select(M.FarmJob)).scalars():
            slug = next((s for s, x in ENGINE["files"].items() if str(x["id"]) == fj.file_ref), None)
            if slug:
                fj.model_id = prods[slug][1].id
                jobs.setdefault(slug, []).append(fj)
        reasons = list(farm.FAIL_REASONS)
        done = {}
        t = ago(hours=5)
        ext = 9000
        for i in range(118):
            slug = R.choices(list(prods), weights=[9, 7, 5, 4, 7, 5, 6, 8, 4, 3, 4, 6, 6, 3, 3, 3, 3])[0]
            p, m, prod, vs, sliced = prods[slug]
            pn = R.choices(list(profs), weights=[25, 20, 12, 10, 12, 14])[0]
            secs = int(sum(p["minutes"]) * 60 * R.uniform(0.97, 1.15))
            t -= timedelta(hours=R.uniform(3, 9.5))
            ok = R.random() < 0.93
            share = 1 if ok else R.uniform(0.1, 0.7)
            ext -= 1
            col = R.choice(p["colors"])
            fj = M.FarmJob(external_id=str(ext), name=sliced.filename, status="completed" if ok else "failed", printer_name=pn, priority=50, quantity=1, source="openprinthq", file_ref=sliced.farm_file_ref, model_id=m.id, material=p["material"], filament_g=sum(p["grams"]), fil_plan=[{"type": p["material"], "color": col[1], "g": sum(p["grams"])}],
                           used_g=round(sum(p["grams"]) * share * R.uniform(0.97, 1.06), 1), used_source="printer", est_time_s=sum(p["minutes"]) * 60, progress=100 if ok else round(share * 100), created_ext=t - timedelta(seconds=secs * share + 5400), started_at=t - timedelta(seconds=secs * share), completed_at=t, seen_at=ago(minutes=1), last_event="print.completed")
            db.add(fj)
            db.flush()
            r = results.get((slug, pn))
            db.add(M.PrintRecord(result_id=r.id if r else None, model_id=m.id, profile_id=profs[pn].id, file_id=sliced.id, outcome="ok" if ok else "failed", source="farm", external_id=str(ext), printer_name=pn, duration_s=int(secs * share), printed_at=t))
            db.add(M.PlateCheck(printer_name=pn, farm_job_id=fj.id, external_job_id=str(ext), job_name=sliced.filename, model_id=m.id, job_outcome=fj.status, state="passed" if ok else "failed", reason=None if ok else R.choice(reasons[:5]), ready_set=True, checked_by=R.choice(["Robin Example", "Casey Example", "Jordan Example"]), checked_at=t + timedelta(minutes=R.randint(4, 50)), created_at=t))
            if ok:
                done.setdefault(slug, []).append(fj)
        p, m, prod, vs, sliced = prods["keychain-tag"]
        last = M.FarmJob(external_id="8001", name=sliced.filename, status="completed", printer_name="P3C", priority=50, quantity=1, source="openprinthq", file_ref=sliced.farm_file_ref, model_id=m.id, material="PLA", filament_g=24, fil_plan=[{"type": "PLA", "color": "#EC6FA9", "g": 24}], used_g=24.4, used_source="printer", est_time_s=4440, progress=100, created_ext=ago(hours=4), started_at=ago(hours=2), completed_at=ago(minutes=46), last_event="print.completed")
        db.add(last)
        db.flush()
        db.add(M.PlateCheck(printer_name="P3C", farm_job_id=last.id, external_job_id="8001", job_name=sliced.filename, model_id=m.id, job_outcome="completed", state="passed", ready_set=True, checked_by="Casey Example", checked_at=ago(minutes=31), created_at=ago(minutes=46)))

        # Orders: two months across three stores, the newest still being made.
        nums = {"woo": 2041, "shopify": 1188, "etsy": 3390120400}
        when = ago(days=58)
        orders = []
        def order(ch, at, status, who, items, **k):
            nums[ch] += 1 if ch != "etsy" else R.randint(300, 9000)
            n = nums[ch]
            total = sum(q * (prods[s][2].sale_price or prods[s][2].price) for s, q, _ in items) + 5.95
            o = M.Order(channel=ch, ext_id=str(n) if ch != "shopify" else f"gid://shopify/Order/{770000 + n}", woo_order_id=n if ch == "woo" else None, number=str(n), status=status, customer=who, total=round(total, 2), currency="USD", placed_at=at, due_at=at + timedelta(days=4), raw={"legacy_id": str(n)}, **k)
            db.add(o)
            db.flush()
            for s, q, vi in items:
                p, m, prod, vs, _ = prods[s]
                v = vs[vi % len(vs)]
                db.add(M.OrderLine(order_id=o.id, sku=v.sku, name=f"{prod.title} - {v.color_name}", qty=q, product_id=prod.id, variant_id=v.id, woo_line_id=n * 10 if ch == "woo" else None, ext_line_id=str(n * 10)))
            db.flush()
            orders.append(o)
            return o
        i = 0
        while when < ago(days=3):
            ch = R.choices(["woo", "shopify", "etsy"], weights=[5, 3, 3])[0]
            pool = [s for s in prods if prods[s][2].live and (ch != "etsy" or prods[s][0]["category"] not in ("Printer parts", "Workshop"))]
            items = [(s, R.choice([1, 1, 1, 2, 3]), R.randrange(3)) for s in R.sample(pool, R.choice([1, 1, 1, 2, 2, 3]))]
            st = R.choices(["completed", "refunded", "cancelled"], weights=[93, 3, 4])[0]
            o = order(ch, when, st, CUSTOMERS[i % len(CUSTOMERS)], items, consumed=st == "completed", consumed_at=when + timedelta(hours=1), routed_at=when + timedelta(minutes=3) if st == "completed" else None, printed_at=when + timedelta(days=1, hours=R.randint(1, 30)) if st == "completed" else None)
            if st == "completed":
                for ln in db.execute(select(M.OrderLine).where(M.OrderLine.order_id == o.id)).scalars():
                    s = next(k for k, x in prods.items() if x[2].id == ln.product_id)
                    if done.get(s):
                        ln.farm_job_ids = [int(done[s].pop().external_id)]
            i += 1
            when += timedelta(hours=R.uniform(6, 34))

        def link(o, slug, n):
            ln = db.execute(select(M.OrderLine).where(M.OrderLine.order_id == o.id, M.OrderLine.sku.like(prods[slug][2].sku + "%"))).scalars().first()
            ids = [x for x in jobs[slug] if not x.order_refs][:n]
            ln.farm_job_ids = [int(x.external_id) for x in ids]
            for x in ids:
                x.order_refs = [o.number]
        new = lambda **k: dict(routed_at=ago(**k))  # noqa: E731
        o1 = order("woo", ago(hours=51), "processing", "Maple Street Cafe (example)", [("hex-planter", 2, 0), ("lamp-shade", 1, 0)], **new(hours=50))
        link(o1, "hex-planter", 2), link(o1, "lamp-shade", 1)
        o2 = order("shopify", ago(hours=33), "processing", "Wren Hollisfen", [("einsy-case", 1, 0), ("lcd-cover", 1, 0)], **new(hours=33))
        link(o2, "einsy-case", 3), link(o2, "lcd-cover", 2)
        o3 = order("etsy", ago(hours=27), "processing", "Tamsin Brackenholt", [("desk-caddy", 1, 0), ("phone-stand", 1, 0)], **new(hours=26))
        link(o3, "desk-caddy", 1), link(o3, "phone-stand", 1)
        o4 = order("woo", ago(hours=20), "processing", "Otis Fennimarsh", [("parts-bin", 1, 0), ("wall-hook", 1, 0)], **new(hours=20))
        link(o4, "parts-bin", 1), link(o4, "wall-hook", 1)
        o5 = order("etsy", ago(hours=16), "processing", "Poppy Larkhollow", [("keychain-tag", 1, 0)], routed_at=ago(hours=15), printed_at=ago(minutes=46))
        db.execute(select(M.OrderLine).where(M.OrderLine.order_id == o5.id)).scalars().first().farm_job_ids = [8001]
        o6 = order("shopify", ago(hours=11), "processing", "Ezra Windlemoor", [("benchy", 1, 0), ("bearing-mount", 1, 0)], **new(hours=10))
        link(o6, "benchy", 2), link(o6, "bearing-mount", 1)
        order("woo", ago(hours=6), "on-hold", "Clementine Dovemere", [("headphone-stand", 1, 0)])
        o7 = order("woo", ago(hours=3), "processing", "Jasper Kettlewyn", [("voron-handles", 1, 0)], **new(hours=3))
        link(o7, "voron-handles", 2)
        order("etsy", ago(minutes=52), "pending", "Ivy Merribank", [("twist-vase", 1, 1), ("gear-set", 1, 0)])
        order("shopify", ago(minutes=14), "processing", "Silas Umberfold", [("drawer-divider", 1, 0)])

        # Quotes: customers' own parts, sliced and priced. The files are this demo's own models under other names.
        set_setting(db, "quote_settings", {"enabled": True, "markup": 2.5, "setup_fee": 3.0, "minimum": 10.0, "currency": "USD", "printer_profile_id": profs["H2D"].id, "materials": [
            {"key": "pla", "label": "PLA", "material": "PLA", "price_per_kg": 21, "enabled": True, "note": "Everyday plastic: crisp detail, indoor use", "colours": [{"name": "Black", "hex": "#1C1C1C"}, {"name": "White", "hex": "#F4F4F4"}, {"name": "Sky Blue", "hex": "#3B82C4"}]},
            {"key": "petg", "label": "PETG", "material": "PETG", "price_per_kg": 24, "enabled": True, "note": "Tougher and heat resistant: functional parts", "colours": [{"name": "Black", "hex": "#1C1C1C"}, {"name": "Signal Red", "hex": "#C94F4F"}]},
            {"key": "asa", "label": "ASA", "material": "ASA", "price_per_kg": 29, "enabled": True, "note": "For outdoors: sun and weather", "colours": [{"name": "Graphite", "hex": "#3A424C"}]}]})
        db.flush()
        from app.services import quotes
        qs = [("shelf-bracket-left.stl", "bearing-mount", "petg", "Black", 8, "ordered", "Hugo Tarnbell", 5), ("camera-mount-v3.stl", "wall-hook", "asa", "Graphite", 2, "ordered", "Daphne Rushwater", 9), ("drawer-front.3mf", "drawer-divider", "pla", "White", 4, "ready", None, 2), ("garden-label.stl", "keychain-tag", "pla", "Sky Blue", 20, "ready", None, 30),
              ("speaker-foot.stl", "gear-set", "pla", "Black", 4, "approved", "Milo Greyfeather", 40), ("cable-tray.stl", "parts-bin", "petg", "Signal Red", 1, "approved", "Nell Underbough", 90), ("thin-wall-test.stl", "lamp-shade", "pla", "White", 1, "refused", "Bram Lanternby", 120), ("assembly.stl", "gear-set", "pla", None, 1, "failed", None, 28)]
        for k, (fn, like, mat, col, qty, st, who, h) in enumerate(qs):
            p = prods[like][0]
            tok = hashlib.sha256(f"demo-quote-{k}".encode()).hexdigest()[:24]
            d = data / "quotes" / tok
            d.mkdir(parents=True, exist_ok=True)
            stl = SEED / "models" / f"{like}.stl"
            shutil.copy(stl, d / "model.stl")
            (d / "preview").mkdir(exist_ok=True)
            shutil.copy(WORK / "png" / f"{like}-1.png", d / "preview" / "preview_plate_1.png")
            q = M.Quote(token=tok, status=st, filename=fn, stored=str((d / "model.stl").relative_to(data)), bytes=stl.stat().st_size, sha256=hashlib.sha256(fn.encode()).hexdigest(), ip=None, printer_profile_id=profs["H2D"].id, size_mm=[96.0, 64.0, 41.5], grams=sum(p["grams"]) if st != "failed" else None, time_s=sum(p["minutes"]) * 60 if st != "failed" else None,
                        sliced_material="PLA", previews=["preview_plate_1.png"] if st != "failed" else [], created_at=ago(hours=h), expires_at=ago(hours=h) + timedelta(days=7), error="The file has two parts that overlap. Ask for a repaired file. (example)" if st == "failed" else None)
            db.add(q)
            db.flush()
            if st != "failed":
                quotes.price(db, q, mat, col, qty)
            if who:
                nums["woo"] += 1
                o = M.Order(channel="woo", ext_id=str(nums["woo"]), woo_order_id=nums["woo"], number=str(nums["woo"]), status={"ordered": "processing", "approved": "completed", "refused": "refunded"}[st], customer=who, total=q.total, currency="USD", placed_at=ago(hours=h - 1), due_at=ago(hours=h - 1) + timedelta(days=4), raw={})
                db.add(o)
                db.flush()
                ln = M.OrderLine(order_id=o.id, sku="CUSTOM-PRINT", name=f"Custom print: {fn}", qty=qty, woo_line_id=nums["woo"] * 10)
                db.add(ln)
                db.flush()
                q.order_id, q.order_line_id = o.id, ln.id
                if st in ("approved", "refused"):
                    q.reviewed_by, q.reviewed_at, q.review_note = "Robin Example", ago(hours=h - 3), None if st == "approved" else "Walls are thinner than the nozzle can print. Refunded in full."

        # Maintenance, weigh-ins, alerts.
        for pn, title, hrs, days, last_d, parts in (("H2D", "Clean and grease the rods", 300, None, 9, []), ("H2D", "Replace the hotend sock", None, 90, 96, []), ("H3C", "Clean the camera and the plate sensor", None, 30, 12, []), ("MK4S", "Check belt tension", 250, None, 20, []), ("U1", "Swap the nozzle on tool 2", 400, None, 41, []), ("H2C", "Empty the purge chute", None, 7, 3, [])):
            db.add(M.MaintPlan(printer_name=pn, title=title, every_hours=hrs, every_days=days, parts=parts, last_done_at=ago(days=last_d), created_at=ago(days=150)))
        db.add(M.MaintTask(printer_name="H2D", title="Replace the hotend sock", source="plan", state="open", due_at=ago(days=6), created_by="plan", created_at=ago(days=6)))
        db.add(M.MaintTask(printer_name="U1", title="Tool 3 clicks when parking", source="manual", state="open", due_at=NOW + timedelta(days=2), notes="Look at the dock magnets.", parts=[{"part_id": part_ids["MAG-6X3"], "qty": 2, "name": "Neodymium magnet 6 x 3 mm"}], created_by="Casey Example", created_at=ago(days=1)))
        for pn, title, d, by in (("MK4S", "Check belt tension", 20, "Jordan Example"), ("H3C", "Clean the camera and the plate sensor", 12, "Casey Example"), ("H2C", "Empty the purge chute", 3, "Robin Example"), ("P3C", "Replace the PTFE tube", 33, "Robin Example")):
            db.add(M.MaintTask(printer_name=pn, title=title, source="plan", state="done", due_at=ago(days=d + 1), created_at=ago(days=d + 2), done_at=ago(days=d), done_by=by, parts_used=[]))
        for s, rem, tr, me in ((4, 612, 210, 221), (11, 340, 455, 447), (27, 780, 95, 99)):
            db.add(M.SpoolWeighIn(spoolman_id=s, remaining_g=rem, tracked_g=tr, measured_g=me, factor=round(me / tr, 3), jobs=[], created_at=ago(days=s / 3)))
        db.flush()
        al = [("print_done", "P3C finished Keychain tag, set of six", "Six tags, checked and off the plate.", "/farm", {"printer": "P3C"}, False, 0.77), ("quote_ordered", "Custom print ordered: camera-mount-v3.stl", "Two pieces in ASA, paid. Look it over before it prints.", "/quotes", None, False, 8), ("maintenance_due", "Maintenance due on H2D", "Replace the hotend sock", "/farm", {"printer": "H2D"}, False, 140),
              ("order_new", "New order 2098 from Jasper Kettlewyn", "Enclosure door handles, pair", "/orders", None, False, 3), ("order_late", f"Order {o1.number} may miss its ship date", "The lamp shade is still waiting for a printer.", "/orders", None, False, 5)]
        for kind, title, msg, lk, subj, urg, h in al:
            db.add(M.Alert(kind=kind, ref=f"demo:{kind}", title=title.replace("2098", o7.number), message=msg, link=lk, subject=subj, urgent=urg, created_at=ago(hours=h), updated_at=ago(hours=h)))
        db.add(M.Alert(kind="print_failed", ref="demo:failed", title="Ribbed lamp shade failed on MK4S", message="Spaghetti or came loose", link="/farm", subject={"printer": "MK4S"}, urgent=True, state="fixed", created_at=ago(days=2), updated_at=ago(days=2), closed_at=ago(days=2), closed_by="Casey Example", fix="Reprinted on H3C"))

        # Background work, for Sync health.
        kinds = [("woo.push_product", "product:3"), ("store.sync_stock", "stock:all"), ("orders.poll", "woo"), ("inventory.refresh_parts", "parts"), ("inventory.refresh_spools", "spools"), ("farm.sync", "farm"), ("stores.push", "shopify:7"), ("farm.sync_product", "product:5"), ("maintenance.check", "plans")]
        for i in range(60):
            k, ref = kinds[i % len(kinds)]
            at = ago(minutes=3 + (59 - i) * 11)
            db.add(M.Job(kind=k, ref=ref, state="done", attempts=1, run_after=at, started_at=at, finished_at=at + timedelta(seconds=R.randint(1, 9)), created_at=at, result={}))
        db.flush()
        n = lambda t: db.execute(text(f"select count(*) from {t}")).scalar()  # noqa: E731
        print({t: n(t) for t in ("model", "image", "product", "variant", "shop_order", "shop_order_line", "farm_job", "quote", "slice_result", "part_cache", "spool_cache", "alert")})

    # A signed-in session for the demo visitor, as the hub's own cookie, for capture.mjs.
    import itsdangerous
    c = itsdangerous.TimestampSigner(settings().session_secret).sign(base64.b64encode(json.dumps({"uid": 1, "team_id": 1, "login": "visitor", "since": int(NOW.timestamp()), "seen": int(NOW.timestamp())}).encode())).decode()
    (WORK / "hubcookie.txt").write_text(c)


main()
