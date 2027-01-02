"""Printables, MakerWorld, Thangs and MyMiniFactory: the hub never reads these sites.

Their terms don't let a program read or copy them (docs/add-by-url.md, "Sites that only a person reads"), so nothing here
makes a request. A model from them arrives in one of two ways:

- the browser add-on sends what the page that the person has open says about the model (sources.from_capture);
- a pasted link gives the model's address and the name in it, and the person fills in the rest.

The files are the person's own download, sent by the add-on or dropped on the model's Files tab."""
import re
from urllib.parse import unquote, urlsplit

from .base import PLATFORM_LABEL

# A model's address up to its number, for a link without a name, and what the path of a link looks like: the part that
# stays (without language, tab or tracking parts), the name and the number.
PAGE = {"printables": "https://www.printables.com/model/", "makerworld": "https://makerworld.com/en/models/",
        "thangs": "https://thangs.com/m/", "myminifactory": "https://www.myminifactory.com/object/3d-print-"}
_NUMBER_FIRST = re.compile(r"/models?/(?P<id>\d+)(?:-(?P<name>[^/]+))?")
_PATH = {"printables": _NUMBER_FIRST, "makerworld": _NUMBER_FIRST,
         "thangs": re.compile(r"(?P<keep>/designer/[^/]+/3d-model/(?P<name>[^/]*?)-(?P<id>\d+))(?:/|$)|/m/(?P<short>\d+)"),
         "myminifactory": re.compile(r"(?P<keep>/object/(?:3d-print-)?(?:(?P<name>[^/]*?)-)?(?P<id>\d+))(?:/|$)")}
# The person's own search (the words go at the end), for the sites on Find models.
SEARCH_PAGE = {"printables": "https://www.printables.com/search/models?q=",
               "makerworld": "https://makerworld.com/en/search/models?keyword="}
SITES = set(PAGE)


def _host(url: str) -> str:
    return (urlsplit(url).hostname or "").lower().removeprefix("www.")


def _match(url: str | None):
    """What a link to one of the sites says, or None. Their paths don't look alike, so each pattern is asked only about its
    own site."""
    for platform, at in PAGE.items():
        if f".{_host(url or '')}".endswith(f".{_host(at)}"):
            return _PATH[platform].search(urlsplit(url).path)
    return None


def parse_id(url: str) -> str | None:
    """The model's number in a link to any of the sites."""
    m = _match(url)
    return (m.group("id") or m.groupdict().get("short")) if m else None


def page(platform: str, ext_id: str, url: str | None = None) -> str:
    """The model's address without language, tab or tracking parts."""
    m = _match(url)
    d = m.groupdict() if m else {}
    if d.get("keep"):
        at = urlsplit(PAGE[platform])
        return f"{at.scheme}://{at.netloc}{d['keep']}"
    return f"{PAGE[platform]}{ext_id}" + (f"-{d['name']}" if d.get("name") else "")


def title(platform: str, ext_id: str, url: str | None = None) -> str:
    """The name in the model's address: /model/3161-3d-benchy is "3d benchy"."""
    m = _match(url)
    name = re.sub(r"[-_\s]+", " ", unquote(m.group("name") or "")).strip() if m else ""
    return name[:1].upper() + name[1:300] if name else f"{PLATFORM_LABEL[platform]} model {ext_id}"
