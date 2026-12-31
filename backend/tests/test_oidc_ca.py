"""How the hub itself reaches the OIDC provider: HUB_OIDC_CA_PEM, a private authority it trusts besides the system's,
and HUB_OIDC_INTERNAL_URL, another way there."""

import datetime as dt
import ssl

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID


def _ca_pem() -> str:
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test private authority")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now).not_valid_after(now + dt.timedelta(days=1))
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True).sign(key, hashes.SHA256()))
    return cert.public_bytes(serialization.Encoding.PEM).decode()


def test_without_a_private_authority_the_system_ones_are_used(monkeypatch):
    from app.auth import oidc_verify
    from app.config import settings
    monkeypatch.setattr(settings(), "oidc_ca_pem", "")
    assert oidc_verify() is True


def test_a_private_authority_is_trusted_alongside_the_system_ones(monkeypatch):
    from app.auth import oidc_verify
    from app.config import settings
    pem = _ca_pem()
    monkeypatch.setattr(settings(), "oidc_ca_pem", pem)
    ctx = oidc_verify()
    assert isinstance(ctx, ssl.SSLContext)
    subjects = [dict(x[0] for x in c["subject"]).get("commonName") for c in ctx.get_ca_certs()]
    assert "Test private authority" in subjects
    assert len(subjects) > 1, "the system's authorities must still be trusted"
    assert ctx.verify_mode == ssl.CERT_REQUIRED and ctx.check_hostname is True


def test_the_hub_asks_the_provider_inside_and_the_browser_goes_to_its_public_address(env, monkeypatch):
    """Behind the person's own proxy the public address may have a certificate the hub does not know."""
    import httpx
    from fastapi.testclient import TestClient
    from app import auth
    from app.config import settings
    from app.main import app
    issuer, asked = "https://hub.test/authelia", []

    def provider(request):
        asked.append(request)
        base = f"{request.headers['x-forwarded-proto']}://{request.headers['x-forwarded-host']}/authelia"
        return httpx.Response(200, json={"issuer": base, "authorization_endpoint": base + "/authorize", "token_endpoint": base + "/token",
                                         "jwks_uri": base + "/jwks.json"})
    monkeypatch.setattr(settings(), "oidc_issuer", issuer)
    monkeypatch.setattr(settings(), "oidc_client_id", "hub")
    monkeypatch.setattr(settings(), "oidc_internal_url", "http://authelia:9091/authelia/")
    monkeypatch.setattr(auth.httpx, "AsyncHTTPTransport", lambda **kw: httpx.MockTransport(provider))
    monkeypatch.setattr(auth, "oauth", auth.OAuth())
    monkeypatch.setattr(auth, "_registered", False)
    r = TestClient(app, base_url="https://hub.test").get("/auth/login?next=/devices", follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"].startswith(issuer + "/authorize?")
    assert [str(q.url) for q in asked] == ["http://authelia:9091/authelia/.well-known/openid-configuration"]
    assert asked[0].headers["host"] == "hub.test"


def test_only_the_provider_is_reached_inside():
    import asyncio
    import httpx
    from app.auth import Inside
    went = []
    way = Inside("https://hub.test/authelia", "http://authelia:9091/authelia",
                 httpx.MockTransport(lambda r: (went.append(str(r.url)), httpx.Response(204))[1]))

    async def ask():
        async with httpx.AsyncClient(transport=way) as c:
            for url in ("https://hub.test/authelia/token?x=1", "https://hub.test/autheliaX", "https://other.test/authelia/token"):
                await c.get(url)
    asyncio.run(ask())
    assert went == ["http://authelia:9091/authelia/token?x=1", "https://hub.test/autheliaX", "https://other.test/authelia/token"]
