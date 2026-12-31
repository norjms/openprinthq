"""Fetching URLs that come from people or from other sites' pages, without letting them reach inside the network.

Used for "add a model by URL" (any site), photos and files named by a model site's answer, and anything the browser
add-on hands over. The rules, in order:

- http or https only, no user:password@ part, port 80 or 443 (or the scheme's default);
- the host name is resolved here and EVERY address it resolves to must be a public one (not private, loopback,
  link-local, carrier-grade NAT, multicast, reserved or unspecified); names ending in .local, .lan, .internal,
  .home.arpa or localhost are refused before any lookup;
- the request then goes to the checked address itself (with the Host header and TLS server name set to the name),
  so a second DNS answer cannot swap in an inside address (DNS rebinding);
- redirects are followed by hand, at most 5, and each hop is checked the same way;
- bodies are read as a stream and cut off at a size limit; the content type must fit what was asked for.

`send` is for the addresses a team's settings or the farm name (an alert channel, a printer's own API). It takes one
hop and never follows a redirect. With inside=True it may also reach a device on the home network, such as a printer or
one's own ntfy, on any port. Even then it never reaches this machine itself, link-local addresses (a cloud's metadata
service) or the container networks the hub is on, where the database and the other services are.
"""
from __future__ import annotations

import ipaddress
import re
import socket
from functools import lru_cache
from dataclasses import dataclass
from email.message import Message
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urljoin, urlsplit

import httpx

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 "
      "OpenPrintHQ/1.0 (+model import)")
MAX_HTML = 5 * 1024 * 1024
MAX_IMAGE = 25 * 1024 * 1024
# How a JPEG, PNG, GIF or WebP (and AVIF or HEIC) starts: some sites send their pictures as plain data.
PICTURE = re.compile(rb"\xff\xd8\xff|\x89PNG\r\n|GIF8[79]a|RIFF....WEBP|....ftyp(?:avif|heic|mif1)", re.S)
MAX_FILE = 500 * 1024 * 1024
MAX_ANSWER = 20 * 1024 * 1024     # what `send` reads of an answer
MAX_REDIRECTS = 5
TIMEOUT = httpx.Timeout(30.0, connect=10.0)
BLOCKED_SUFFIX = (".local", ".lan", ".internal", ".home.arpa", ".localdomain", ".localhost", ".intranet", ".corp")
MODEL_EXT = (".3mf", ".stl", ".step", ".stp", ".obj", ".zip", ".f3d", ".scad", ".gcode", ".bgcode")
FILE_TYPES = ("application/sla", "application/vnd.ms-pki.stl", "application/x-navistyle", "model/stl", "model/x.stl-binary",
              "model/x.stl-ascii", "model/3mf", "application/vnd.ms-package.3dmanufacturing-3dmodel+xml", "model/step",
              "application/step", "application/stp", "model/obj", "application/zip", "application/x-zip-compressed",
              "application/octet-stream", "binary/octet-stream", "application/x-binary", "text/plain", "application/x-tgif")


class FetchError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


@dataclass
class Fetched:
    url: str                    # final URL after redirects
    status: int
    content_type: str
    content: bytes | None
    filename: str | None
    size: int | None


def _address(ip: str):
    a = ipaddress.ip_address(ip.split("%")[0])
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    if a.version == 6 and a.sixtofour:
        a = a.sixtofour
    return a


def ip_is_public(ip: str) -> bool:
    try:
        a = _address(ip)
    except ValueError:
        return False
    return bool(a.is_global) and not a.is_multicast and not a.is_reserved and not a.is_unspecified


def container_networks(route: str, inet6: str, in_container: bool) -> list:
    """The container networks this process is on, from /proc/net/route and /proc/net/if_inet6. In a container on its
    own network that is every network it is attached to. On the host's network (docker0 or a br- bridge is there) it is
    those bridges only, and outside a container there are none: the network it is on is then the home network."""
    nets: dict[str, list] = {}
    for line in route.splitlines()[1:]:
        f = line.split()
        if len(f) < 8 or f[2] != "00000000" or f[7] == "00000000":     # through a gateway, or the default route
            continue
        dest, mask = (ipaddress.IPv4Address(bytes.fromhex(x)[::-1]) for x in (f[1], f[7]))
        nets.setdefault(f[0], []).append(ipaddress.ip_network(f"{dest}/{mask}", strict=False))
    for line in inet6.splitlines():
        f = line.split()
        if len(f) == 6:
            nets.setdefault(f[5], []).append(ipaddress.ip_network((int(f[0], 16), int(f[2], 16)), strict=False))
    bridges = [n for n in nets if n == "docker0" or n.startswith("br-")]
    use = bridges or ([n for n in nets if n != "lo"] if in_container else [])
    return [x for n in use for x in nets[n]]


@lru_cache(maxsize=1)
def _own_networks() -> tuple:
    def read(p):
        try:
            return Path(p).read_text()
        except OSError:
            return ""
    inside = any(Path(p).exists() for p in ("/.dockerenv", "/run/.containerenv"))
    return tuple(container_networks(read("/proc/net/route"), read("/proc/net/if_inet6"), inside))


def ip_is_device(ip: str, own=None) -> bool:
    """A public address, or a device on the home network: see `send`."""
    try:
        a = _address(ip)
    except ValueError:
        return False
    if a.is_loopback or a.is_link_local or a.is_multicast or a.is_unspecified or str(a) == "255.255.255.255":
        return False
    if a.version == 4 and (a.is_reserved or a in ipaddress.ip_network("0.0.0.0/8")):
        return False
    return not any(a in n for n in (_own_networks() if own is None else own) if n.version == a.version)


def resolve(host: str) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise FetchError(f"{host} could not be found ({e.strerror or e})", 400) from None
    return list(dict.fromkeys(i[4][0] for i in infos))


def check_url(url: str, resolver=None, inside: bool = False) -> tuple[str, str, int, list[str]]:
    """(scheme, host, port, allowed addresses) or FetchError. inside: a device on the home network is allowed too."""
    resolver = resolver or resolve
    if not isinstance(url, str) or len(url) > 4000:
        raise FetchError("not a usable link")
    u = urlsplit(url.strip())
    scheme = (u.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise FetchError("only http and https links can be used" if inside else "only http and https links can be imported")
    if u.username or u.password or "@" in (u.netloc or ""):
        raise FetchError("links with a user name or password in them are refused")
    host = (u.hostname or "").rstrip(".").lower()
    if not host:
        raise FetchError("the link has no host")
    try:
        port = u.port or (443 if scheme == "https" else 80)
    except ValueError:
        raise FetchError("the link's port is not valid") from None
    if inside:
        here = host == "localhost" or host.endswith(".localhost")
        ips = [] if here else [host] if _is_ip(host) else resolver(host)
        if not ips and not here:
            raise FetchError(f"{host} has no address")
        if here or not all(ip_is_device(ip) for ip in ips):
            raise FetchError(f"{host} is the hub's own machine or one of its services, which this address may not name")
        return scheme, host, port, ips
    if port not in (80, 443):
        raise FetchError("only the standard web ports (80 and 443) are allowed")
    if host == "localhost" or host.endswith(BLOCKED_SUFFIX) or "." not in host and not _is_ip(host):
        raise FetchError("that address is inside a private network; only public sites can be imported from")
    if _is_ip(host):
        ips = [host]
    else:
        ips = resolver(host)
    if not ips:
        raise FetchError(f"{host} has no address")
    bad = [ip for ip in ips if not ip_is_public(ip)]
    if bad:
        raise FetchError("that address is inside a private network; only public sites can be imported from")
    return scheme, host, port, ips


def _is_ip(h: str) -> bool:
    try:
        ipaddress.ip_address(h.strip("[]"))
        return True
    except ValueError:
        return False


def _filename(resp: httpx.Response, url: str) -> str | None:
    cd = resp.headers.get("content-disposition")
    if cd:
        m = Message()
        m["content-disposition"] = cd
        name = m.get_param("filename*", header="content-disposition") or m.get_param("filename", header="content-disposition")
        if isinstance(name, tuple):
            name = name[2]
        if name:
            name = unquote(str(name)).strip().strip('"')
            if name.lower().startswith("utf-8''"):
                name = name[7:]
            return PurePosixPath(name.replace("\\", "/")).name or None
    return PurePosixPath(unquote(urlsplit(url).path)).name or None


def looks_like_model(name: str | None) -> bool:
    return bool(name) and name.lower().endswith(MODEL_EXT)


def _pinned(c: httpx.Client, method: str, url: str, host: str, scheme: str, ip: str, headers: dict, **kw) -> httpx.Request:
    """The request to the checked address itself, under the host's own name."""
    u = urlsplit(url)
    netloc = (f"[{ip}]" if ":" in ip else ip) + (f":{u.port}" if u.port else "")
    name = f"[{host}]" if ":" in host else host
    return c.build_request(method, u._replace(netloc=netloc).geturl(), headers={**headers, "Host": name + (f":{u.port}" if u.port else "")},
                           extensions={"sni_hostname": host} if scheme == "https" else {}, **kw)


def send(method: str, url: str, *, inside: bool = False, headers: dict | None = None, timeout: float = 30, resolver=None,
         transport: httpx.BaseTransport | None = None, **kw) -> httpx.Response:
    """One request to an address that a team's settings or the farm name, checked like the rest (above). The answer comes
    back whatever its status, a redirect included; it is never followed."""
    url = url.strip() if isinstance(url, str) else url
    scheme, host, _, ips = check_url(url, resolver, inside)
    # A private authority in SSL_CERT_FILE still counts, as it does for httpx.get; a proxy in the environment does not.
    with httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False, verify=httpx.create_ssl_context(),
                      transport=transport) as c:
        resp = c.send(_pinned(c, method, url, host, scheme, ips[0], headers or {}, **kw), stream=True)
        try:
            buf = bytearray()
            for chunk in resp.iter_bytes(65536):
                buf += chunk
                if len(buf) > MAX_ANSWER:
                    raise FetchError(f"{host} answered more than {MAX_ANSWER // 1048576} MB", 502)
        finally:
            resp.close()
    # Named by the address that was asked for, so an error says that and not the pinned one.
    left = {k: v for k, v in resp.headers.items() if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")}
    return httpx.Response(resp.status_code, headers=left, content=bytes(buf), request=httpx.Request(method, url))


def fetch(url: str, kind: str = "file", max_bytes: int | None = None, headers: dict | None = None,
          resolver=None, transport: httpx.BaseTransport | None = None) -> Fetched:
    """kind: html (a web page), image, file (a model file) or page (html, or a model file's headers only:
    content None and the caller fetches it again as a file)."""
    limit = max_bytes or {"html": MAX_HTML, "page": MAX_HTML, "image": MAX_IMAGE}.get(kind, MAX_FILE)
    h = {"User-Agent": UA, "Accept": {"html": "text/html,application/xhtml+xml", "page": "text/html,*/*;q=0.8",
                                      "image": "image/avif,image/webp,image/*;q=0.9"}.get(kind, "*/*"),
         **(headers or {})}
    current = url
    with httpx.Client(timeout=TIMEOUT, follow_redirects=False, trust_env=False, verify=True, transport=transport) as c:
        for _hop in range(MAX_REDIRECTS + 1):
            scheme, host, port, ips = check_url(current, resolver)
            req = _pinned(c, "GET", current, host, scheme, ips[0], h)
            try:
                resp = c.send(req, stream=True)
            except httpx.TimeoutException:
                raise FetchError(f"{host} did not answer in time", 504) from None
            except httpx.HTTPError as e:
                raise FetchError(f"could not reach {host}: {str(e)[:120]}", 502) from None
            try:
                if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                    current = urljoin(current, resp.headers["location"])
                    continue
                if resp.status_code >= 400:
                    raise FetchError(f"{host} answered {resp.status_code}", 502 if resp.status_code >= 500 else 400)
                ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
                name = _filename(resp, current)
                size = int(resp.headers["content-length"]) if (resp.headers.get("content-length") or "").isdigit() else None
                is_html = ctype in ("text/html", "application/xhtml+xml")
                if kind == "page" and not is_html:
                    if ctype in FILE_TYPES or looks_like_model(name):
                        return Fetched(current, resp.status_code, ctype, None, name, size)
                    raise FetchError(f"that link is a {ctype or 'file of unknown type'}, not a web page or a model file")
                if kind == "html" and not is_html:
                    raise FetchError(f"expected a web page, got {ctype or 'unknown content'}")
                unnamed = kind == "image" and ctype in ("", "application/octet-stream", "binary/octet-stream")
                if kind == "image" and not (ctype.startswith("image/") or unnamed):
                    raise FetchError(f"expected an image, got {ctype or 'unknown content'}")
                if kind == "file":
                    if is_html or not (ctype in FILE_TYPES or looks_like_model(name) or ctype.startswith("model/")):
                        raise FetchError(f"expected a model file (STL, 3MF, STEP, OBJ, ZIP), got {ctype or 'unknown content'}"
                                         + (" - the site probably wants you signed in: use the browser add-on" if is_html else ""))
                if size is not None and size > limit:
                    raise FetchError(f"the file is {size // 1048576} MB; the limit is {limit // 1048576} MB", 413)
                buf = bytearray()
                for chunk in resp.iter_bytes(65536):
                    buf += chunk
                    if len(buf) > limit:
                        raise FetchError(f"the download passed the {limit // 1048576} MB limit and was stopped", 413)
                if unnamed and not PICTURE.match(buf):
                    raise FetchError("expected an image, got a file of unknown type")
                return Fetched(current, resp.status_code, ctype, bytes(buf), name, len(buf))
            finally:
                resp.close()
    raise FetchError("too many redirects")


def image_bytes(url: str) -> bytes:
    """For import_normalized(fetch_bytes=...): an image from a public host, at most 25 MB."""
    from ..clients.base import ApiError
    try:
        return fetch(url, "image").content or b""
    except FetchError as e:
        raise ApiError("photos", e.status, e.message) from None


def file_bytes(url: str) -> tuple[str, bytes]:
    from ..clients.base import ApiError
    try:
        f = fetch(url, "file")
    except FetchError as e:
        raise ApiError("download", e.status, e.message) from None
    return (f.filename or "model.stl"), (f.content or b"")


_TAG = re.compile(r"<[^>]+>")


def text(s: str | None, limit: int = 300) -> str:
    return re.sub(r"\s+", " ", _TAG.sub(" ", s or "")).strip()[:limit]
