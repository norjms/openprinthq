"""Printables and MakerWorld: the hub never reads these sites.

Their terms ban programs that read or copy them (docs/add-by-url.md, "Sites that only a person reads"), so nothing here
makes a request. A model from them arrives in one of two ways:

- the browser add-on sends what the page that the person has open says about the model (sources.from_capture);
- a pasted link gives the model's address and the name in it, and the person fills in the rest.

The files are the person's own download, sent by the add-on or dropped on the model's Files tab."""
import re
from urllib.parse import unquote, urlsplit

from .base import PLATFORM_LABEL

# The address up to the model's number, and the person's own search (the words go at the end).
PAGE = {"printables": "https://www.printables.com/model/", "makerworld": "https://makerworld.com/en/models/"}
SEARCH_PAGE = {"printables": "https://www.printables.com/search/models?q=",
               "makerworld": "https://makerworld.com/en/search/models?keyword="}
SITES = set(PAGE)


def parse_id(url: str) -> str | None:
    """The model's number in a link to either site."""
    m = re.search(r"/models?/(\d+)", urlsplit(url or "").path)
    return m.group(1) if m else None


def _name(url: str | None) -> str:
    m = re.search(r"/models?/\d+-([^/?#]+)", urlsplit(url or "").path)
    return m.group(1) if m else ""


def page(platform: str, ext_id: str, url: str | None = None) -> str:
    """The model's address without language, tab or tracking parts."""
    name = _name(url)
    return f"{PAGE[platform]}{ext_id}" + (f"-{name}" if name else "")


def title(platform: str, ext_id: str, url: str | None = None) -> str:
    """The name in the model's address: /model/3161-3d-benchy is "3d benchy"."""
    name = re.sub(r"[-_]+", " ", unquote(_name(url))).strip()
    return name[:1].upper() + name[1:300] if name else f"{PLATFORM_LABEL[platform]} model {ext_id}"
