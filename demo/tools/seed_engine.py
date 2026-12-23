"""Fills a throwaway print engine with the demo's example farm: printers, files (built here, sliced plates and all),
projects, queue, history, filament and maintenance. tools/capture.mjs then records what the pages are answered.

Run from the engine's repository with its Python, against an engine that has just been started once on an empty
DATA_DIR:  python /path/to/demo/tools/seed_engine.py http://127.0.0.1:8000
SPDX-License-Identifier: AGPL-3.0-or-later"""
import asyncio
import io
import json
import math
import random
import sys
import urllib.request
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import trimesh

HERE = Path(__file__).resolve().parent
SEED = HERE.parent / "seed"
ENGINE = sys.argv[1].rstrip("/") + "/api/v1"
CATALOG = json.loads((SEED / "catalog.json").read_text())
FIL = json.loads((SEED / "filaments.json").read_text())["filaments"]
REC = json.loads((SEED / "recorded.json").read_text())
R = random.Random(20261222)
NOW = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
MODEL_ID = {"H2D": "O1D", "MK4S": "MK4S", "H3C": "N10", "U1": "Snapmaker U1", "H2C": "O1C", "P3C": "N11"}
FOR = ["H2D", "H2C", "P3C", "H3C"]


def call(method, path, body=None, files=None, raw=False):
    headers, data = {}, None
    if files:
        b = uuid.uuid4().hex
        out = io.BytesIO()
        for name, (fn, content) in files.items():
            out.write(f'--{b}\r\nContent-Disposition: form-data; name="{name}"; filename="{fn}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
            out.write(content + b"\r\n")
        out.write(f"--{b}--\r\n".encode())
        data, headers["Content-Type"] = out.getvalue(), f"multipart/form-data; boundary={b}"
    elif body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    req = urllib.request.Request(ENGINE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            t = r.read()
            return t if raw else (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path}: {e.code} {e.read()[:600]!r}")


def mesh(name):
    p = SEED / "models" / f"{name}.stl"
    m = trimesh.load_mesh(p if p.exists() else SEED / "open-models" / f"{name}.stl")
    lo, hi = m.bounds
    m.apply_translation([-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]])
    return m


def plate_mesh(items):
    ms = []
    for name, x, y, rot, *_ in items:
        m = mesh(name)
        m.apply_transform(trimesh.transformations.rotation_matrix(math.radians(rot), [0, 0, 1]))
        m.apply_translation([128 + x, 128 + y, 0])
        ms.append((name, m))
    return ms


def gcode(items, minutes, grams, material, layer=0.4):
    """Outlines only, a layer at a time: enough for the farm's preview to show the part growing."""
    whole = trimesh.util.concatenate([m for _, m in plate_mesh(items)])
    top = whole.bounds[1][2]
    n = max(2, int(top / layer))
    out = ["; HEADER_BLOCK_START", "; OpenPrintHQ demo", f"; total layer number: {n}", f"; estimated printing time (normal mode) = {minutes // 60}h {minutes % 60}m 0s",
           f"; total filament used [g] : {grams:.2f}", f"; filament_type = {material}", "; layer_height = 0.2", "; HEADER_BLOCK_END", "G21", "G90", "M83", "G28"]
    zs = np.arange(n) * layer + layer / 2
    e = 0
    for i, sec in enumerate(whole.section_multiplane([0, 0, 0], [0, 0, 1], zs)):
        out += [";LAYER_CHANGE", f";Z:{zs[i] + layer / 2:.2f}", f"G1 Z{zs[i] + layer / 2:.2f} F600", ";TYPE:Outer wall"]
        if sec is None:
            continue
        T = sec.metadata.get("to_3D", np.eye(4))
        for path in sec.discrete:
            pts = trimesh.transform_points(np.column_stack([path, np.zeros(len(path))]), T)[:, :2]
            keep = [pts[0]]
            for q in pts[1:]:
                if np.hypot(*(q - keep[-1])) > 1.1:
                    keep.append(q)
            keep.append(pts[-1])
            if len(keep) < 4:
                continue
            out.append(f"G0 X{keep[0][0]:.1f} Y{keep[0][1]:.1f}")
            for a, q in zip(keep, keep[1:]):
                e = np.hypot(*(q - a)) * 0.033
                out.append(f"G1 X{q[0]:.1f} Y{q[1]:.1f} E{e:.2f}")
    return "\n".join(out + ["M104 S0", "M140 S0", "; EXECUTABLE_BLOCK_END", ""]), n


def png(jpg_path, size=(512, 384)):
    from PIL import Image
    im = Image.open(jpg_path).convert("RGB").resize(size)
    b = io.BytesIO()
    im.quantize(96).save(b, "PNG", optimize=True)
    return b.getvalue()


def sliced_3mf(p, model_id):
    b = io.BytesIO()
    layers = []
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="gcode" ContentType="text/x.gcode"/></Types>')
        z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        objs, build, oid = [], [], 0
        for i, items in enumerate(p["plates"]):
            for name, m in plate_mesh(items):
                oid += 1
                v = "".join(f'<vertex x="{a:.2f}" y="{c:.2f}" z="{d:.2f}"/>' for a, c, d in m.vertices)
                t = "".join(f'<triangle v1="{a}" v2="{c}" v3="{d}"/>' for a, c, d in m.faces)
                objs.append(f'<object id="{oid}" type="model" name="{name}"><mesh><vertices>{v}</vertices><triangles>{t}</triangles></mesh></object>')
                build.append(f'<item objectid="{oid}" transform="1 0 0 0 1 0 0 0 1 {i * 300} 0 0"/>')
        meta = f'<metadata name="Title">{p["name"]}</metadata><metadata name="Designer">{(p.get("designer") or ["Pebblefork Prints"])[0]}</metadata><metadata name="License">{(p.get("license") or ["", "Own design"])[1]}</metadata><metadata name="Application">OpenPrintHQ demo</metadata>'
        z.writestr("3D/3dmodel.model", f'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">{meta}<resources>{"".join(objs)}</resources><build>{"".join(build)}</build></model>')
        plates_xml = []
        color = p["colors"][0][1]
        for i, items in enumerate(p["plates"]):
            g, n = gcode(items, p["minutes"][i], p["grams"][i], p["material"])
            layers.append(n)
            z.writestr(f"Metadata/plate_{i + 1}.gcode", g)
            pic = png(SEED / "models" / f'{p["slug"]}-plate-{i + 1}.jpg')
            z.writestr(f"Metadata/plate_{i + 1}.png", pic)
            z.writestr(f"Metadata/plate_{i + 1}_small.png", png(SEED / "models" / f'{p["slug"]}-plate-{i + 1}.jpg', (128, 96)))
            pc = next((it[4] for it in items if len(it) > 4), color)
            ob = "".join(f'<object identify_id="{100 + i * 20 + k}" name="{it[0]}" skipped="false"/>' for k, it in enumerate(items))
            plates_xml.append(f'<plate><metadata key="index" value="{i + 1}"/><metadata key="printer_model_id" value="{model_id}"/><metadata key="nozzle_diameters" value="0.4"/><metadata key="prediction" value="{p["minutes"][i] * 60}"/><metadata key="weight" value="{p["grams"][i]:.2f}"/><metadata key="curr_bed_type" value="Textured PEI Plate"/>{ob}<filament id="{i + 1 if any(len(it) > 4 for it in items) else 1}" type="{p["material"]}" color="{pc}" used_m="{p["grams"][i] / 2.98:.2f}" used_g="{p["grams"][i]:.2f}"/></plate>')
        z.writestr("Metadata/slice_info.config", f'<?xml version="1.0" encoding="UTF-8"?><config>{"".join(plates_xml)}</config>')
        hexes = [c for c in dict.fromkeys([it[4] for pl in p["plates"] for it in pl if len(it) > 4])] or [color]
        z.writestr("Metadata/project_settings.config", json.dumps({"layer_height": "0.2", "nozzle_diameter": ["0.4"], "filament_type": [p["material"]] * len(hexes), "filament_colour": hexes, "curr_bed_type": "Textured PEI Plate", "sparse_infill_density": "15%", "wall_loops": "3", "printer_model": "Bambu Lab H2D", "bed_temperature": ["60"], "nozzle_temperature": ["220"]}))
    return b.getvalue(), layers


async def main():
    from sqlalchemy import select, text

    from backend.app.core.database import async_session
    from backend.app.models.archive import PrintArchive
    from backend.app.models.library import LibraryFile
    from backend.app.models.maintenance import PrinterMaintenance
    from backend.app.models.print_log import PrintLogEntry
    from backend.app.models.print_queue import PrintQueueItem
    from backend.app.models.printer import Printer

    async with async_session() as db:
        for p in REC["printers"]:
            db.add(Printer(id=p["n"], name=p["name"], serial_number=f"DEMO{p['n']:04d}", ip_address=f"192.0.2.{10 + p['n']}", access_code="", model=(MODEL_ID[p["name"]] if p["name"] not in ("H2D", "H2C") else p["name"]),
                           connection_type=p["connection_type"], nozzle_count=p["nozzle_count"], is_active=False, location="Print room" if p["n"] < 5 else "Back room", show_filament_panel=True, print_hours_offset=0,
                           runtime_seconds=R.randint(150, 900) * 3600))
        await db.commit()
    for g, members, color in (("Bambu Lab", [1, 3, 5, 6], "#3B82C4"), ("Any PLA printer", [1, 2, 3, 4, 5, 6], "#4AA36A")):
        call("POST", "/printer-groups/", {"name": g, "description": f"Any free printer of {len(members)}", "color": color, "printer_ids": members})

    # Files: one sliced project per product, and a few loose ones that belong to no model.
    files = {}
    loose = {"desk-caddy": "desk-caddy-wide-test.stl", "hex-planter": "hex-planter-tall-test.stl", "parts-bin": "parts-bin-no-lip.stl", "wall-hook": "wall-hook-v2.stl"}
    for i, p in enumerate(CATALOG["products"]):
        data, layers = sliced_3mf(p, MODEL_ID[FOR[i % 4]] if FOR[i % 4] not in ("H2D", "H2C") else FOR[i % 4])
        name = p["name"].replace(",", "") + ".gcode.3mf"
        f = call("POST", "/library/files", files={"file": (name, data)})
        files[p["slug"]] = dict(id=f["id"], layers=layers, name=name, size=len(data), p=p)
        print("file", f["id"], name, len(data) // 1024, "KB", len(layers), "plates")
        if p["slug"] in loose:
            call("POST", "/library/files", files={"file": (loose[p["slug"]], (SEED / "models" / f'{p["slug"]}.stl').read_bytes())})

    # Projects.
    due = lambda d: (NOW + timedelta(days=d)).isoformat()
    projects = [
        dict(name="Shop restock, January", description="Best sellers for the shop shelves", color="#8fd3ff", target_count=24, target_parts_count=48, tags="shop, restock", due_date=due(9), priority="high", budget=180, notes="<p>Print the caddies and bins first. Pack each bin with four magnets.</p>"),
        dict(name="Maple Street Cafe tables", description="Twelve hex planters and six lamp shades", color="#ffb38a", target_count=18, tags="wholesale", due_date=due(5), priority="urgent", budget=240, notes="<p>Terracotta planters, sand shades. Felt feet on every planter.</p>"),
        dict(name="MK3S refresh kits", description="Electronics case, screen cover and knob, with hardware", color="#e0b23f", target_count=15, target_parts_count=20, tags="printer parts", due_date=due(16), priority="normal", budget=130, notes="<p>Five kits. Bag the screws and nuts with each case.</p>"),
        dict(name="Workshop bins and mounts", description="For our own tool wall", color="#9be28f", target_count=20, tags="workshop", priority="low"),
        dict(name="Craft fair gifts", description="Benchys, keychains and gear sets", color="#ec6fa9", target_count=30, tags="fair, gifts", due_date=due(-12), priority="normal"),
    ]
    pid = [call("POST", "/projects/", b)["id"] for b in projects]
    bom = {1: [("Mailer box, medium", 24, 24, 0.61), ("Neodymium magnet 8 x 3 mm", 32, 18, 0.15), ("Felt foot 20 mm", 48, 48, 0.03)], 2: [("Felt foot 20 mm", 72, 72, 0.03), ("LED bulb E14, 4 W", 6, 6, 2.10), ("Mailer box, large", 4, 4, 0.95)],
           3: [("Socket head screw M3 x 10", 65, 65, 0.05), ("Hex nut M3", 35, 35, 0.02), ("Neodymium magnet 6 x 3 mm", 10, 4, 0.11)], 4: [("Ball bearing 608-2RS", 8, 8, 0.68), ("Neodymium magnet 8 x 3 mm", 40, 0, 0.15)], 5: [("Split ring 25 mm", 60, 60, 0.04)]}
    for k, rows in bom.items():
        for n, need, have, price in rows:
            b = call("POST", f"/projects/{pid[k - 1]}/bom", {"name": n, "quantity_needed": need, "unit_price": price})
            call("PATCH", f"/projects/{pid[k - 1]}/bom/{b['id']}", {"quantity_acquired": have})
    for k, slugs in ((1, ["desk-caddy", "parts-bin", "phone-stand"]), (3, ["einsy-case", "lcd-cover"])):
        v = call("POST", f"/projects/{pid[k - 1]}/versions", {"label": "First layout"})
        folder = v.get("folder_id") or v.get("id")
        for s in slugs:
            data, _ = sliced_3mf(files[s]["p"], "H2D")
            call("POST", f"/library/files?folder_id={folder}", files={"file": (files[s]["name"], data)})
    call("PATCH", f"/projects/{pid[4]}", {"status": "completed"})

    # Filament library: SpoolmanDB's names and colors, plus a made-up brand in the products' own colors.
    spools = 0
    for f in FIL:
        for s in f["spools"]:
            call("POST", "/inventory/spools", {"material": f["material"], "subtype": f["line"] or None, "color_name": f["color"], "rgba": f["hex"] + "FF", "brand": f["vendor"], "label_weight": f["weight"], "core_weight": int(f["spool_weight"]),
                 "weight_used": s["used"], "nozzle_temp_min": f["extruder"][0], "nozzle_temp_max": f["extruder"][-1], "cost_per_kg": round(f["price"] / f["weight"] * 1000, 2), "storage_location": s["location"]})
            spools += 1

    # History: two months of prints, most of them fine.
    async with async_session() as db:
        lib = {f.id: f for f in (await db.execute(select(LibraryFile))).scalars()}
        t = NOW - timedelta(hours=3)
        plist = [f for f in files.values()]
        proj_of = {"desk-caddy": 0, "parts-bin": 0, "phone-stand": 0, "hex-planter": 1, "lamp-shade": 1, "einsy-case": 2, "lcd-cover": 2, "bearing-mount": 3, "benchy": 4, "keychain-tag": 4, "gear-set": 4}
        reasons = ["Spaghetti detected", "Filament ran out", "First layer did not stick", "Layer shift"]
        for i in range(132):
            f = plist[R.choices(range(len(plist)), weights=[9, 7, 5, 4, 7, 5, 6, 8, 4, 3, 4, 6, 6, 3, 3, 3, 3])[0]]
            p, plate = f["p"], R.randrange(len(f["layers"]))
            pr = R.choices([1, 2, 3, 4, 5, 6], weights=[25, 14, 22, 15, 14, 10])[0]
            secs = int(p["minutes"][plate] * 60 * R.uniform(0.96, 1.09))
            end = t - timedelta(minutes=R.randint(5, 90))
            t = t - timedelta(hours=R.uniform(3.2, 14))
            st = R.choices(["completed", "failed", "cancelled"], weights=[90, 6, 4])[0]
            if st != "completed":
                secs = int(secs * R.uniform(0.1, 0.8))
            start = end - timedelta(seconds=secs)
            grams = p["grams"][plate] * (1 if st == "completed" else R.uniform(0.1, 0.7))
            lf = lib[f["id"]]
            c = R.choice(p["colors"])
            a = PrintArchive(printer_id=pr, project_id=pid[proj_of[p["slug"]]] if p["slug"] in proj_of and R.random() < 0.55 else None, library_file_id=lf.id, filename=f["name"], file_path=lf.file_path, file_size=f["size"], thumbnail_path=lf.thumbnail_path,
                             print_name=p["name"] + (f", plate {plate + 1}" if len(f["layers"]) > 1 else ""), print_time_seconds=p["minutes"][plate] * 60, filament_used_grams=round(grams, 1), filament_type=p["material"], filament_color=c[1], layer_height=0.2, total_layers=f["layers"][plate] * 2, nozzle_diameter=0.4,
                             bed_temperature=60, nozzle_temperature=220, bed_type="Textured PEI Plate", status=st, started_at=start, completed_at=end, plate_id=plate + 1, cost=round(grams * 0.023, 2), failure_reason=R.choice(reasons) if st == "failed" else None, created_at=start,
                             quantity=len(p["plates"][plate]), energy_kwh=round(secs / 3600 * 0.13, 2), energy_cost=round(secs / 3600 * 0.13 * 0.15, 2), designer=(p.get("designer") or ["Pebblefork Prints"])[0], is_favorite=R.random() < 0.08)
            db.add(a)
            await db.flush()
            db.add(PrintLogEntry(archive_id=a.id, print_name=a.print_name, plate_id=a.plate_id, printer_name=REC["printers"][pr - 1]["name"], printer_id=pr, status=st, started_at=start, completed_at=end, duration_seconds=secs, filament_type=p["material"], filament_color=c[1],
                                 filament_used_grams=round(grams, 1), cost=a.cost, energy_kwh=a.energy_kwh, energy_cost=a.energy_cost, failure_reason=a.failure_reason, thumbnail_path=lf.thumbnail_path, created_at=end))
            lf.print_count = (lf.print_count or 0) + 1
            lf.last_printed_at = max(lf.last_printed_at or start, start)
        await db.commit()

        # Queue: jobs waiting for a printer, a model or a group, some with several plates.
        q = [("desk-caddy", 1, dict(printer_id=1), 0), ("einsy-case", 2, dict(printer_id=5), 2), ("einsy-case", 3, dict(printer_id=5), 2), ("hex-planter", 1, dict(target_group_id=1), 1), ("hex-planter", 1, dict(target_group_id=1), 1), ("lamp-shade", 1, dict(printer_id=3), 1),
             ("benchy", 1, dict(target_group_id=2), None), ("benchy", 2, dict(target_group_id=2), None), ("parts-bin", 1, dict(printer_id=6), 0), ("phone-stand", 1, dict(printer_id=2), 0), ("lcd-cover", 1, dict(target_model="H2C"), 2), ("lcd-cover", 2, dict(target_model="H2C"), 2),
             ("voron-handles", 1, dict(printer_id=4), None), ("voron-handles", 2, dict(printer_id=4), None), ("wall-hook", 1, dict(target_group_id=2), None), ("bearing-mount", 1, dict(printer_id=1), 3)]
        for i, (s, plate, target, pr) in enumerate(q):
            f = files[s]
            db.add(PrintQueueItem(library_file_id=f["id"], position=i + 1, status="pending", plate_id=plate, project_id=pid[pr] if pr is not None else None, required_filament_types=json.dumps([f["p"]["material"]]), print_time_seconds=f["p"]["minutes"][plate - 1] * 60,
                                  manual_start=True if i in (6, 7, 12, 13) else False, **target))
        # One row under way for every printer: the page shows it, with the real print's name, while that printer prints.
        f = files["gear-set"]
        for p in REC["printers"]:
            db.add(PrintQueueItem(library_file_id=f["id"], position=0, status="printing", plate_id=1, printer_id=p["n"], required_filament_types=json.dumps([f["p"]["material"]]), print_time_seconds=f["p"]["minutes"][0] * 60, started_at=NOW - timedelta(minutes=40)))
        await db.commit()
    for p in REC["printers"]:
        call("GET", f"/maintenance/printers/{p['n']}")
    async with async_session() as db:
        for m in (await db.execute(select(PrinterMaintenance))).scalars():
            pr = await db.get(Printer, m.printer_id)
            total = (pr.runtime_seconds or 0) / 3600
            m.last_performed_hours = max(0.0, total - R.choice([4, 12, 30, 55, 80, 120, 160]))
            m.last_performed_at = NOW - timedelta(days=R.randint(1, 40))
        await db.commit()
    call("PATCH", "/settings", {"currency": "USD", "energy_cost_per_kwh": 0.15})
    (Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "../.work").mkdir(parents=True, exist_ok=True)
    out = (Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "../.work") / "engine.json"
    out.write_text(json.dumps({"files": {k: {"id": v["id"], "layers": v["layers"], "name": v["name"]} for k, v in files.items()}, "projects": pid}))
    print("spools", spools, "projects", pid)


asyncio.run(main())
