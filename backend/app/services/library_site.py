"""A model from a model site into the farm's library, ready to slice, with no draft product made of it, and what the
library knows about where a file came from.

The hub downloads only from sites that let it (sources.reads_files). From the others the person downloads the model
themselves, and what the 3MF says about its designer and license is read from the file (from_3mf).
"""
import html
import io
import logging
import re
import shutil
import tempfile
import zipfile
from pathlib import Path

from PIL import Image as PILImage
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..clients import farm as farm_client
from ..clients.base import ApiError
from ..config import settings
from ..models import LibraryOrigin
from . import licensing

log = logging.getLogger("hub.library_site")
KINDS = (".3mf", ".stl")                  # what the library's Slice takes
MAX_FILES, MAX_PICTURES, MAX_FILE = 60, 6, 800_000_000
MAX_UNPACKED = 2_000_000_000
_META = re.compile(r"<metadata\s+name=\"([^\"]{1,60})\"[^>]*>([^<]{0,2000})</metadata>", re.I)


def same_model(url: str | None) -> tuple[str, str] | None:
    """What two addresses of one model have in common: the site and the model's id there."""
    from .. import sources
    try:
        return sources.detect(url or "")
    except ValueError:
        return None


def in_library(files: list[dict], url: str) -> list[dict]:
    """The library's files that came from this model's page."""
    want = same_model(url)
    return [f for f in files if want and f.get("external_url") and same_model(f["external_url"]) == want]


def from_3mf(path: str | Path) -> dict:
    """What a 3MF says about itself: title, designer, license. Empty for a file that says nothing."""
    try:
        with zipfile.ZipFile(path) as z:
            name = next((n for n in z.namelist() if n.lower().lstrip("/") == "3d/3dmodel.model"), None)
            if not name:
                return {}
            with z.open(name) as f:
                head = f.read(262_144).decode("utf-8", "replace")        # it stands before the model itself
    except (OSError, zipfile.BadZipFile, RuntimeError, NotImplementedError):
        return {}
    said = {k.rsplit(":", 1)[-1].lower(): " ".join(html.unescape(html.unescape(v)).split()) for k, v in _META.findall(head)}
    out = {"title": said.get("title"), "designer": said.get("designer"), "license": said.get("license") or said.get("licenseterms")}
    return {k: v for k, v in out.items() if v}


def keep(db: Session, f: dict, *, platform: str | None = None, url: str | None = None, title: str | None = None,
         designer: str | None = None, license_raw: str | None = None, pictures: list[str] | None = None) -> None:
    """Write down where a library file came from. What is known already stays unless this says more."""
    row = db.execute(select(LibraryOrigin).where(LibraryOrigin.file_id == int(f["id"]))).scalar()
    made = str(f.get("created_at") or "")[:40]
    if row and row.made != made:              # another file had this id before
        db.delete(row)
        db.flush()
        row = None
    if not row:
        row = LibraryOrigin(file_id=int(f["id"]), made=made, pictures=[])
        db.add(row)
    for k, v, n in (("platform", platform, 40), ("url", url, 1000), ("title", title, 300), ("designer", designer, 120)):
        if v:
            setattr(row, k, str(v)[:n])
    if license_raw:
        row.license_raw, row.license_code = str(license_raw)[:300], licensing.normalize(license_raw, platform or row.platform or "web")
    if pictures:
        row.pictures = pictures
    db.flush()


def origins(db: Session) -> dict[int, LibraryOrigin]:
    return {r.file_id: r for r in db.execute(select(LibraryOrigin)).scalars()}


def shape(row: LibraryOrigin | None, f: dict) -> dict | None:
    """Where a file came from, for the phone; None when nothing is known, or the row is about an earlier file."""
    from ..sources import PLATFORM_LABEL
    if not row or row.made != str(f.get("created_at") or "")[:40]:
        return None
    lic = licensing.info(row.license_code) if row.license_code else None
    return {"site": PLATFORM_LABEL.get(row.platform) if row.platform and row.platform != "web" else None, "title": row.title,
            "designer": row.designer, "license": (lic["label"] if lic and lic["code"] != "UNKNOWN" else row.license_raw) or None,
            "sellable": lic["sell"] if lic and lic["code"] != "UNKNOWN" else None, "pictures": len(row.pictures or [])}


def picture(row: LibraryOrigin | None, n: int) -> Path | None:
    if not row or not 1 <= n <= len(row.pictures or []):
        return None
    p = Path(settings().data_dir) / row.pictures[n - 1]
    return p if p.is_file() else None


def forget_gone(db: Session, files: list[dict]) -> None:
    """Drop what is kept about files that left the library, and the pictures no file has any more."""
    there = {int(f["id"]): str(f.get("created_at") or "")[:40] for f in files if f.get("id") is not None}
    rows = list(db.execute(select(LibraryOrigin)).scalars())
    gone = [r for r in rows if there.get(r.file_id) != r.made]
    used = {p for r in rows if r not in gone for p in r.pictures or []}
    for r in gone:
        for p in set(r.pictures or []) - used:
            (Path(settings().data_dir) / p).unlink(missing_ok=True)
        db.delete(r)
    db.flush()


def _pictures(db: Session, n: dict, getb) -> list[str]:
    """The model's first pictures, made smaller, in the hub's data folder."""
    from ..tenant import current_team_id
    key = re.sub(r"[^A-Za-z0-9_-]", "_", f"{current_team_id() or 0}-{n['platform']}-{n['id']}")[:120]
    folder = Path(settings().data_dir) / "library-pictures" / key
    out = []
    for u in [u for u in n.get("photos") or [] if u][:MAX_PICTURES]:
        try:
            with PILImage.open(io.BytesIO(getb(u))) as im:
                im.thumbnail((1280, 1280))
                folder.mkdir(parents=True, exist_ok=True)
                p = folder / f"{len(out) + 1}.jpg"
                im.convert("RGB").save(p, "JPEG", quality=85)
        except (ApiError, OSError, ValueError, PILImage.DecompressionBombError) as e:
            log.warning("a picture of %s %s was left out: %s", n["platform"], n["id"], str(e)[:120])
            continue
        out.append(str(p.relative_to(settings().data_dir)))
    return out


def _models(files: list[tuple[str, bytes]], td: Path) -> tuple[list[Path], int]:
    """The STL and 3MF files among them, also inside a zip, on disk; and how many others were left."""
    out, left, total = [], 0, 0

    def put(name: str, write) -> None:
        d = td / str(len(out))
        d.mkdir()
        p = d / (re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", Path(name.replace("\\", "/")).name)[-150:] or "model.stl")
        write(p)
        out.append(p)

    for name, data in files:
        low = name.lower()
        if low.endswith(KINDS) and data and len(out) < MAX_FILES:
            put(name, lambda p, b=data: p.write_bytes(b))
        elif low.endswith(".zip"):
            try:
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    for zi in z.infolist():
                        if zi.is_dir() or "__macosx/" in zi.filename.lower():
                            continue
                        total += zi.file_size
                        if not zi.filename.lower().endswith(KINDS) or not zi.file_size or zi.file_size > MAX_FILE \
                                or total > MAX_UNPACKED or len(out) >= MAX_FILES:
                            left += 1
                            continue

                        def unpack(p, zi=zi, z=z):
                            with z.open(zi) as src, open(p, "wb") as dst:
                                shutil.copyfileobj(src, dst)
                        put(zi.filename, unpack)
            except (zipfile.BadZipFile, RuntimeError, NotImplementedError):
                left += 1
        else:
            left += 1
    return out, left


def bring(db: Session, platform: str, ext_id: str, url: str, actor: str | None = None) -> dict:
    """Download a model's files into the library, with its page, designer, license and pictures. Makes no product."""
    from .. import sources
    from ..jobs import event
    n = sources.fetch(db, platform, ext_id, url)
    files, getb = sources.files_and_pictures(db, n)
    farm, done = farm_client(), []
    page = (n.get("url") or url)[:500]
    with tempfile.TemporaryDirectory(dir=settings().data_dir) as td:
        models, left = _models(files, Path(td))
        del files
        if not models:
            raise ApiError(platform, 400, "it has no STL or 3MF file to slice")
        for p in models:
            r = farm.add_library_file(str(p), p.name)
            if r.get("id"):
                done.append({"id": int(r["id"]), "filename": r["filename"], "reused": r["reused"], **from_3mf(p)})
    listed = farm.e("GET", "/library/files?include_root=false", retries=1) or []
    there = {int(f["id"]): f for f in listed if f.get("id") is not None}
    forget_gone(db, listed)
    pics = _pictures(db, n, getb)
    who = (n.get("designer") or {}).get("name")
    for d in done:
        f = there.get(d["id"])
        if not f:
            continue
        if not f.get("external_url"):
            try:
                farm.e("PUT", f"/library/files/{d['id']}", json={"external_url": page}, retries=1)
            except ApiError as e:
                log.warning("the page of library file %s was not kept: %s", d["id"], e)
        keep(db, f, platform=platform, url=page, title=n.get("title"), designer=who or d.get("designer"),
             license_raw=n.get("license_raw") or d.get("license"), pictures=pics)
    new = sum(1 for d in done if not d["reused"])
    label = sources.PLATFORM_LABEL[platform]
    if new:
        event(db, "farm:library", f"{n.get('title') or 'A model'}: {new} file{'' if new == 1 else 's'} added to the library from {label}", actor=actor)
    return {"title": n.get("title"), "files": [{k: d[k] for k in ("id", "filename", "reused")} for d in done], "left_out": left}
