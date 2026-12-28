"""Text and hardware of a model that comes from a model site: plain text, counts, and parts in InvenTree."""
import re

from bs4 import BeautifulSoup
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import PartCache


def html_to_text(html: str | None) -> str:
    if not html:
        return ""
    soup = BeautifulSoup(html, "html.parser")
    for br in soup.find_all("br"):
        br.replace_with("\n")
    for li in soup.find_all("li"):
        li.insert(0, "- ")
    parts = []
    for el in soup.find_all(["p", "li", "h1", "h2", "h3", "h4", "div"], recursive=True):
        if el.find(["p", "li", "div"]):
            continue
        t = el.get_text("", strip=False).strip()
        if t:
            parts.append(t)
    text = "\n\n".join(parts) if parts else soup.get_text("\n").strip()
    return re.sub(r"\n{3,}", "\n\n", text).strip()


PACK = re.compile(r"\((\d+)\s*(?:pcs|pieces|pack)\)", re.I)


def ensure_part(db: Session, title: str, link: str | None, sku: str | None, supplier: str | None,
                origin: str) -> int:
    """Find an InvenTree part by name/SKU or create one under Hardware/From <site>."""
    from ..clients import inventree
    from .inventory import refresh_parts
    t = (title or "").strip()[:180]
    for pc in db.execute(select(PartCache)).scalars():
        if pc.name.lower() == t.lower() or (sku and any((s.get("sku") or "").lower() == sku.lower() for s in pc.suppliers or [])):
            return pc.inventree_part_id
    inv = inventree()
    cats = {c["pathstring"]: c["pk"] for c in inv.categories()}
    path = f"Hardware/From {origin}"
    if path not in cats:
        parent = cats.get("Hardware") or inv.create_category("Hardware")["pk"]
        cats[path] = inv.create_category(f"From {origin}", parent, f"Parts listed by {origin} models")["pk"]
    part = inv.create_part({"name": t, "category": cats[path], "description": t,
                            "component": True, "purchaseable": True, "active": True})
    if supplier or link:
        comps = {c["name"].lower(): c["pk"] for c in inv.companies(is_supplier="true")}
        sname = supplier or "Unknown supplier"
        sid = comps.get(sname.lower()) or inv.create_company(sname)["pk"]
        pack = PACK.search(t)
        inv.create_supplier_part({"part": part["pk"], "supplier": sid, "SKU": (sku or t)[:90], "link": link or "",
                                  "pack_quantity": pack.group(1) if pack else "1"})
    refresh_parts(db)
    return part["pk"]


def parse_qty_line(line: str) -> tuple[int, str]:
    """'4 x M3x8 screws' -> (4, 'M3x8 screws'); 'Magnet 6x3mm x 8' -> (8, 'Magnet 6x3mm'); 'M3x10 bolt' -> (1, ...)."""
    line = line.strip()
    m = re.match(r"^(\d+)\s*(?:pcs?\.?|pieces?|x|\u00d7)\s+(.+)$", line, re.I) or re.match(r"^(\d+)\s+(\D.*)$", line)
    if m:
        return int(m.group(1)), m.group(2).strip()
    m = re.match(r"^(.+?)\s+(?:x|\u00d7)\s*(\d+)\s*(?:pcs?|pieces?)?$", line, re.I)
    if m and not re.search(r"\bM\d+$", m.group(1).strip(), re.I):   # "Bolt M3 x 10" is a size, not a count
        return int(m.group(2)), m.group(1).strip()
    m = re.match(r"^(.+?)\s*[:=]\s*(\d+)\s*(?:pcs?|pieces?)?$", line, re.I) or \
        re.match(r"^(.+?)\s*\(\s*x?\s*(\d+)\s*\)$", line, re.I)
    if m:
        return int(m.group(2)), m.group(1).strip()
    return 1, line
