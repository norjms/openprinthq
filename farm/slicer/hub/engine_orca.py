"""OrcaSlicer engine (command line, run under a virtual display)."""
import json
import os
import re
import shutil
import zipfile
from pathlib import Path

from fastapi import HTTPException

from . import profiles
from .common import run, run_quick

NAME = "orca"
LABEL = "OrcaSlicer"
HOME = Path(os.environ.get("ORCA_HOME", "/app/squashfs-root"))
APP = HOME / "AppRun"
SYSTEM_SRC = HOME / "resources" / "profiles"
XVFB = ["xvfb-run", "-a", "-s", "-screen 0 1280x1024x24"]


def available() -> bool:
    return APP.exists()


def version() -> str:
    return os.environ.get("ORCASLICER_VERSION") or "unknown"


def system_dir(work: Path) -> Path:
    return work / "system"


def install(work: Path):
    """Copy the release's system presets to the work volume once per version (the CLI needs them in datadir)."""
    sysd = system_dir(work)
    stamp = sysd / ".orca-version"
    if not stamp.exists() or stamp.read_text() != version():
        if sysd.exists():
            shutil.rmtree(sysd)
        shutil.copytree(SYSTEM_SRC, sysd)
        stamp.write_text(version())


def _env(datadir: Path) -> dict:
    return {"XDG_RUNTIME_DIR": "/tmp", "HOME": str(datadir), "LIBGL_ALWAYS_SOFTWARE": "1"}


# ---------- presets ----------

def machines(q: str = "") -> list[dict]:
    names = [n for n in profiles.visible("machine") if q.lower() in n.lower()]
    return [{**profiles.machine_summary(n), "engine": NAME} for n in sorted(names)]


def presets(kind: str, machine: str, filament_type: str | None = None, process: str | None = None) -> list[dict]:
    kind = {"print": "process", "material": "filament"}.get(kind, kind)
    if kind not in ("process", "filament"):
        raise HTTPException(404)
    if machine not in profiles.index()["machine"]:
        raise HTTPException(404, f"unknown printer preset {machine!r}")
    return profiles.for_machine(kind, machine, filament_type)


def resolve(kind: str, name: str):
    return profiles.resolve({"print": "process", "material": "filament", "printer": "machine"}.get(kind, kind), name)


# ---------- slicing ----------

def _user_preset(datadir: Path, kind: str, jid: str, idx: int, inherits: str | None, overrides: dict, full: dict | None = None) -> Path:
    folder = datadir / "user" / "default" / kind
    folder.mkdir(parents=True, exist_ok=True)
    name = f"hub {jid[:8]} {kind} {idx}"
    body = dict(full or {})
    body.update({"type": kind, "name": name, "from": "User", "version": body.get("version") or f"{version()}.0"})
    if inherits:
        body["inherits"] = inherits
    elif not full:
        raise HTTPException(400, f"no {kind} preset given")
    for k, v in (overrides or {}).items():
        if k in ("type", "name", "from", "inherits", "version"):
            continue
        if isinstance(v, bool):
            body[k] = "1" if v else "0"
        elif isinstance(v, list):
            body[k] = [str(x) for x in v]
        else:
            body[k] = str(v)
    p = folder / f"{name}.json"
    p.write_text(json.dumps(body, indent=1))
    return p


def _parse_outputs(out: Path) -> dict:
    res = {}
    rj = out / "result.json"
    if rj.exists():
        try:
            res = json.loads(rj.read_text())
        except ValueError:
            pass
    plates = []
    for st in sorted(out.glob("plate_*.statistics.json"), key=lambda p: int(re.findall(r"\d+", p.name)[0])):
        try:
            d = json.loads(st.read_text())
        except ValueError:
            continue
        s = d.get("summary") or {}
        n = int(re.findall(r"\d+", st.name)[0])
        plates.append({"plate": n, "time_s": round(s.get("time") or 0), "weight_g": round(s.get("weight") or 0, 2),
                       "layers": s.get("layer_count"), "filament_changes": s.get("filament_changes"),
                       "cost": s.get("filament_cost"),
                       "filaments": [{"slot": f.get("id"), "grams": round(f.get("weight") or 0, 2),
                                      "length_mm": round(f.get("length") or 0, 1),
                                      "support_g": round((f.get("support") or {}).get("weight") or 0, 2),
                                      "flush_g": round((f.get("flush") or {}).get("weight") or 0, 2),
                                      "tower_g": round((f.get("prime_tower") or {}).get("weight") or 0, 2)}
                                     for f in s.get("filaments") or []],
                       "objects": [{"name": o.get("name"), "weight_g": round(o.get("weight") or 0, 2)}
                                   for o in d.get("objects") or []]})
    return {"result": res, "plates": plates}


def _previews(out: Path, sliced: str | None) -> list[str]:
    if not sliced or not (out / sliced).exists():
        return []
    names = []
    try:
        with zipfile.ZipFile(out / sliced) as z:
            for n in z.namelist():
                m = re.fullmatch(r"Metadata/plate_(\d+)\.png", n)
                if m:
                    target = out / f"preview_plate_{m.group(1)}.png"
                    target.write_bytes(z.read(n))
                    names.append(target.name)
    except zipfile.BadZipFile:
        pass
    return sorted(names)


def slice(job: Path, jid: str, sp: dict, models: list[Path], fname: str, work: Path) -> dict:
    idx = profiles.index()
    machine, machine_cfg = sp.get("machine"), sp.get("machine_config")
    if machine_cfg:
        machine_cfg = dict(machine_cfg)
        base = machine_cfg.get("inherits")
        if base and base not in idx["machine"]:
            raise HTTPException(400, f"imported printer inherits an unknown preset {base!r}")
        machine = base or machine_cfg.get("name") or "imported printer"
    elif machine not in idx["machine"]:
        raise HTTPException(400, f"unknown printer preset {machine!r}")
    process = sp.get("process") or (profiles.pick_process(machine, sp.get("layer_height")) if machine in idx["machine"] else None)
    if process not in idx["process"]:
        raise HTTPException(400, f"unknown process preset {process!r}")
    fils = sp.get("filaments") or []
    if not fils and not sp.get("use_project_filaments") and machine in idx["machine"]:
        f = profiles.pick_filament(machine, sp.get("material") or "PLA")
        fils = [f] if f else []
    for f in fils:
        if f not in idx["filament"]:
            raise HTTPException(400, f"unknown filament preset {f!r}")
    has_3mf = any(m.suffix.lower() == ".3mf" for m in models)
    datadir, out = job / "data", job / "out"
    datadir.mkdir()
    (datadir / "system").symlink_to(system_dir(work))

    m_json = _user_preset(datadir, "machine", jid, 0, None if machine_cfg and not machine_cfg.get("inherits") else machine,
                          sp.get("machine_overrides"), full=machine_cfg)
    # the command line refuses any post-processing script, and some Prusa presets carry an empty one ([""])
    p_json = _user_preset(datadir, "process", jid, 0, process, {"post_process": [], **(sp.get("process_overrides") or {})})
    f_over = sp.get("filament_overrides") or []
    f_jsons = [_user_preset(datadir, "filament", jid, i, f, f_over[i] if i < len(f_over) else {}) for i, f in enumerate(fils)]

    is_bbl = (profiles.machine_summary(machine).get("vendor") == "BBL") if machine in idx["machine"] else False
    out_3mf = f"{Path(fname).stem[:80]}.{'gcode.3mf' if is_bbl else '3mf'}"
    settings_args = ["--load-settings", f"{m_json};{p_json}"]
    if f_jsons:
        settings_args += ["--load-filaments", ";".join(str(p) for p in f_jsons)]
    copies = max(1, min(int(sp.get("copies") or 1), 100))
    if copies > 1 and not has_3mf and not f_jsons:
        raise HTTPException(400, "copies need a filament preset")

    # The command line has no build plate option and treats a plain model file as a Cool Plate job (wrong bed
    # temperature, plate mismatch on the printer). So a plain model is first saved as a project by Orca itself,
    # the project's plate is set to the printer's own (H2D: Textured PEI), and that project is sliced.
    bed = sp.get("bed_type") or (machine_cfg or {}).get("default_bed_type")
    if not bed and machine in idx["machine"]:
        bed = profiles.default_bed_type(machine)
    staged = None
    if not has_3mf and bed:
        staged = _stage_project(job, datadir, settings_args, _transform_args(sp, False, models, copies), models, bed)
    if staged:
        models, has_3mf = [staged], True
    elif has_3mf and (sp.get("bed_type") or sp.get("single_filament")):
        # a plate chosen for the printer also replaces the plate saved in a designer's project; a printer that holds
        # one filament prints every part of a multi-colour project in filament 1
        models = [_patch_project(m, job / f"plate_{i}.3mf", sp.get("bed_type"), bool(sp.get("single_filament")))
                  if m.suffix.lower() == ".3mf" else m for i, m in enumerate(models)]

    cmd = [str(APP), "--datadir", str(datadir), "--slice", str(int(sp.get("plate", 0))), *settings_args,
           "--export-statistics", "--outputdir", str(out), "--export-3mf", out_3mf]
    if staged:
        cmd += ["--arrange", "0", "--orient", "0"]          # placed, turned and copied when the project was made
    else:
        cmd += _transform_args(sp, has_3mf, models, copies)
        if copies > 1 and has_3mf:
            i = cmd.index("--slice")
            cmd[i + 1] = str(max(1, int(sp.get("plate") or 1)))
            cmd += ["--repetitions", str(copies)]
    meta_tags = {k: str(v) for k, v in (sp.get("metadata") or {}).items() if re.fullmatch(r"[A-Za-z0-9_.-]{1,40}", k)}
    if meta_tags:
        clean = lambda s: s.replace(";", ",")[:200]  # noqa: E731
        cmd += ["--metadata-name", ";".join(meta_tags), "--metadata-value", ";".join(clean(v) for v in meta_tags.values())]
    if sp.get("strict"):
        cmd.append("--strict")
    if has_3mf and sp.get("allow_newer_file", True):
        cmd.append("--allow-newer-file")
    cmd += [str(m) for m in models]

    code, stdout, stderr = run(XVFB + cmd, cwd=job, env=_env(datadir))
    parsed = _parse_outputs(out)
    rc = (parsed["result"] or {}).get("return_code", code)
    files = sorted(p.name for p in out.iterdir() if p.is_file() and p.name != "result.json")
    sliced = out_3mf if out_3mf in files else None
    shutil.rmtree(datadir / "user", ignore_errors=True)
    return {"ok": rc == 0 and bool(parsed["plates"]), "return_code": rc, "machine": machine, "process": process,
            "filaments": fils, "error": "" if rc == 0 else ((parsed["result"] or {}).get("error_string") or (stderr or stdout)[-600:]),
            "warnings": (parsed["result"] or {}).get("warnings") or [], "plates": parsed["plates"],
            "files": sorted(set(files) | set(_previews(out, sliced))), "sliced_file": sliced, "sliced_3mf": sliced,
            "previews": _previews(out, sliced), "log_tail": "\n".join((stdout + "\n" + stderr).strip().splitlines()[-25:])}


def _transform_args(sp: dict, has_3mf: bool, models: list[Path], copies: int) -> list[str]:
    """Placement options: arrange, orient, which face rests on the bed, repair, scale, copies of a plain model."""
    arrange = sp.get("arrange")
    if arrange is None:
        arrange = not has_3mf or len(models) > 1
    args = ["--arrange", "1" if arrange else "0", "--orient", "1" if sp.get("orient") else "0"]
    if sp.get("ground_face_normal"):
        args += ["--ground-face-normal", ",".join(str(float(x)) for x in sp["ground_face_normal"])]
    elif sp.get("ground_largest_face"):
        args.append("--ground-largest-face")
    if sp.get("repair"):
        args.append("--repair")
    if sp.get("scale"):
        args += ["--scale", str(float(sp["scale"]))]
    if copies > 1 and not has_3mf:
        args += ["--clone-objects", ",".join([str(copies)] * len(models))]
    return args


_EXTRUDER_RX = re.compile(r'(key="extruder"\s+value=")\d+(")')
_PAINT_RX = re.compile(rb'\s(?:paint_color|mmu_segmentation)="[^"]*"')


def _patch_project(src: Path, dst: Path, bed: str | None, single: bool) -> Path:
    """A copy of a project with its build plate set and, for a one-filament printer, every part and painted area
    in filament 1. The original when it has no project settings or can't be read."""
    try:
        with zipfile.ZipFile(src) as zi:
            if "Metadata/project_settings.config" not in zi.namelist():
                return src
            with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zo:
                for item in zi.infolist():
                    data = zi.read(item.filename)
                    if item.filename == "Metadata/project_settings.config" and bed:
                        st = json.loads(data)
                        st["curr_bed_type"] = bed
                        data = json.dumps(st, indent=4).encode()
                    elif single and item.filename == "Metadata/model_settings.config":
                        data = _EXTRUDER_RX.sub(r"\g<1>1\g<2>", data.decode("utf-8", "ignore")).encode()
                    elif single and item.filename.startswith("3D/") and item.filename.endswith(".model"):
                        data = _PAINT_RX.sub(b"", data)
                    zo.writestr(item, data)
        return dst
    except (zipfile.BadZipFile, ValueError, KeyError):
        return src


def _stage_project(job: Path, datadir: Path, settings_args: list[str], transforms: list[str], models: list[Path],
                   bed: str) -> Path | None:
    """Save plain models as an Orca project with the printer's build plate set; None to slice them as they are."""
    pre = job / "pre"
    pre.mkdir(exist_ok=True)
    cmd = [str(APP), "--datadir", str(datadir), *settings_args, *transforms, "--outputdir", str(pre),
           "--export-3mf", "project.3mf", *[str(m) for m in models]]
    code, _, _ = run(XVFB + cmd, cwd=job, env=_env(datadir))
    src = pre / "project.3mf"
    if code != 0 or not src.exists():
        return None
    dst = job / "in_project.3mf"
    try:
        with zipfile.ZipFile(src) as zi, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zo:
            found = False
            for item in zi.infolist():
                data = zi.read(item.filename)
                if item.filename == "Metadata/project_settings.config":
                    st = json.loads(data)
                    st["curr_bed_type"] = bed
                    data = json.dumps(st, indent=4).encode()
                    found = True
                zo.writestr(item, data)
        return dst if found else None
    except (zipfile.BadZipFile, ValueError, KeyError):
        return None


# ---------- inspection ----------

def inspect(job: Path, models: list[Path], what: str) -> dict:
    """what: mesh (bounding boxes and faces it can rest on) or paint (painted colours, seams, supports)."""
    flag = {"mesh": "--inspect-mesh", "paint": "--inspect-paint"}.get(what)
    if not flag:
        raise HTTPException(400, "inspect mesh or paint")
    datadir = job / "data"
    datadir.mkdir(exist_ok=True)
    code, stdout, stderr = run_quick(XVFB + [str(APP), "--datadir", str(datadir), flag] + [str(m) for m in models],
                                     cwd=job, env=_env(datadir), timeout=300)
    start = stdout.find("{") if "{" in stdout else stdout.find("[")
    try:
        data = json.loads(stdout[start:]) if start >= 0 else None
    except ValueError:
        data = None
    if data is None:
        raise HTTPException(422, f"could not inspect the model: {(stderr or stdout)[-300:]}")
    return data
