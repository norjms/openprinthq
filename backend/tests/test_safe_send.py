"""Requests to addresses from a team's settings or the farm (services/safe_fetch.send): what they may reach."""
import httpx
import pytest

from app.services import safe_fetch
from app.services.safe_fetch import FetchError, container_networks, ip_is_device, send

HEAD = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n"
CONTAINER = HEAD + "eth0\t00000000\t010014AC\t0003\t0\t0\t0\t00000000\t0\t0\t0\n" + "eth0\t000014AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0\n"
HOST = (HEAD + "eno1\t0001A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0\n" + "docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0\n"
        + "br-1f\t000014AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0\n")
IF6 = "00000000000000000000000000000001 01 80 10 80       lo\nfd000000000000000000000000000002 05 40 00 80     eth0\n"


def names(n):
    return [str(x) for x in n]


def test_the_container_networks_are_known():
    assert names(container_networks(CONTAINER, IF6, True)) == ["172.20.0.0/16", "fd00::/64"]
    assert names(container_networks(HOST, "", True)) == ["172.17.0.0/16", "172.20.0.0/16"]     # on the host's network
    assert container_networks(CONTAINER, IF6, False) == []                                    # no container: the home network


def test_a_device_at_home_is_reached_and_the_hubs_own_services_are_not():
    own = container_networks(CONTAINER, IF6, True)
    for ip in ("192.168.1.35", "10.0.0.5", "172.21.0.9", "198.18.0.7", "8.8.8.8", "fd12::5"):
        assert ip_is_device(ip, own), ip
    for ip in ("127.0.0.1", "::1", "169.254.169.254", "::ffff:169.254.169.254", "fe80::1", "0.0.0.0", "0.1.2.3", "224.0.0.1", "240.0.0.1",
               "255.255.255.255", "172.20.0.5", "::ffff:172.20.0.5", "fd00::5", "not an address"):
        assert not ip_is_device(ip, own), ip


@pytest.fixture
def names_at(monkeypatch):
    table = {"ntfy.lan": ["192.168.1.9"], "postgres": ["172.20.0.5"], "mixed.lan": ["192.168.1.9", "172.20.0.5"], "hooks.example": ["8.8.8.8"]}
    monkeypatch.setattr(safe_fetch, "_own_networks", lambda: tuple(container_networks(CONTAINER, "", True)))
    return lambda h: table[h]


def test_send_goes_to_the_checked_address_under_its_own_name(names_at):
    seen = []

    def handler(req):
        seen.append((req.method, str(req.url), req.headers["host"], req.headers.get("title"), req.read()))
        return httpx.Response(200, json={"ok": True})
    r = send("POST", "http://ntfy.lan:8080/farm", inside=True, content=b"hi", headers={"Title": "T"}, resolver=names_at,
             transport=httpx.MockTransport(handler))
    r.raise_for_status()
    assert r.json() == {"ok": True}
    assert seen == [("POST", "http://192.168.1.9:8080/farm", "ntfy.lan:8080", "T", b"hi")]


@pytest.mark.parametrize("url", ["http://postgres:5432/", "http://mixed.lan/", "http://127.0.0.1:18367/api", "http://localhost/", "http://[::1]/",
                                 "http://169.254.169.254/latest/meta-data/", "http://172.20.0.5/", "file:///etc/passwd", "http://u:p@ntfy.lan/"])
def test_send_refuses_the_hubs_own_side_even_for_a_device(names_at, url):
    with pytest.raises(FetchError):
        send("GET", url, inside=True, resolver=names_at, transport=httpx.MockTransport(lambda r: pytest.fail("it was sent")))


def test_send_to_a_public_service_stays_public(names_at):
    ok = httpx.MockTransport(lambda r: httpx.Response(200))
    assert send("POST", "https://hooks.example/x", json={}, resolver=names_at, transport=ok).status_code == 200
    for url in ("http://ntfy.lan/x", "https://192.168.1.9/x", "https://hooks.example:8443/x"):
        with pytest.raises(FetchError):
            send("POST", url, json={}, resolver=names_at, transport=ok)


def test_a_redirect_is_never_followed(names_at):
    calls = []

    def handler(req):
        calls.append(str(req.url))
        return httpx.Response(302, headers={"location": "http://postgres:5432/"})
    r = send("GET", "http://ntfy.lan/x", inside=True, resolver=names_at, transport=httpx.MockTransport(handler))
    assert r.status_code == 302 and len(calls) == 1
    with pytest.raises(httpx.HTTPStatusError):
        r.raise_for_status()


def test_too_long_an_answer_is_cut_off(names_at, monkeypatch):
    monkeypatch.setattr(safe_fetch, "MAX_ANSWER", 1024)
    with pytest.raises(FetchError):
        send("GET", "http://ntfy.lan/x", inside=True, resolver=names_at, transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"x" * 5000)))
