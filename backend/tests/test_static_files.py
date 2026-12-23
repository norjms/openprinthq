"""The hub's page route serves the files of its own front end and nothing else on the machine."""
import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def site(tmp_path, monkeypatch):
    from app import main
    static = tmp_path / "static"
    (static / "theme").mkdir(parents=True)
    (static / "index.html").write_text("the hub's page")
    (static / "favicon.svg").write_text("<svg/>")
    (static / "theme" / "apps.css").write_text("body{}")
    (tmp_path / "secret.txt").write_text("a secret")
    monkeypatch.setattr(main, "STATIC", static)
    return TestClient(main.app), tmp_path


def raw(client, path):
    """GET with the path as it is: a client tidies ".." and "//" away, and someone attacking does not."""
    import httpx
    return client.get(httpx.URL(scheme="http", host="testserver", raw_path=path.encode()), follow_redirects=False)


def test_its_own_files(site):
    client, _ = site
    assert client.get("/favicon.svg").text == "<svg/>"
    assert client.get("/theme/apps.css").text == "body{}"


@pytest.mark.parametrize("path", ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/theme/../../secret.txt",
                                  "/theme/..%2f..%2fsecret.txt", "/{abs}", "/%2f{abs}", "//{abs}"])
def test_nothing_outside(site, path):
    client, root = site
    r = raw(client, path.replace("{abs}", str(root / "secret.txt")))
    assert "a secret" not in r.text
