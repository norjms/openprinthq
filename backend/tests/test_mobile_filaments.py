"""The farm's filament library under the phone API."""
from test_mobile_farm import _as, c, farm  # noqa: F401  (fixtures)

F = "/api/mobile/v1/filament-library"
ONE = {"vendor": "Example", "name": "PLA Plus", "type": "PLA", "settings": {"nozzle_temperature": "215"}}


def _farm_says(farm, answer):  # noqa: F811
    seen = []

    def request(method, path, **kw):
        seen.append((method, path, kw.get("json"), kw.get("params")))
        return answer
    farm.request = request
    return seen


def test_the_farm_answers(c, farm):  # noqa: F811
    seen = _farm_says(farm, {"filaments": [{"id": 4}]})
    assert c.get(F).json() == {"filaments": [{"id": 4}]}
    assert c.get(F + "/defaults?type=PLA").status_code == 200
    assert seen[1] == ("GET", "/api/filaments/defaults", None, {"type": "PLA", "base": ""})


def test_adding_changing_sending_and_removing(c, farm):  # noqa: F811
    seen = _farm_says(farm, {"id": 4})
    assert c.post(F, json=ONE).status_code == 200
    assert c.put(F + "/4", json={**ONE, "to_bambu": False}).status_code == 200
    assert c.post(F + "/send").status_code == 200
    assert c.delete(F + "/4").status_code == 200
    assert [x[:2] for x in seen] == [("POST", "/api/filaments"), ("PUT", "/api/filaments/4"), ("POST", "/api/filaments/send"), ("DELETE", "/api/filaments/4")]
    assert seen[1][2]["to_bambu"] is False and seen[1][2]["settings"] == {"nozzle_temperature": "215"}


def test_looking_is_not_changing(c, farm, monkeypatch):  # noqa: F811
    _farm_says(farm, {})
    _as(monkeypatch, "view")
    assert c.get(F).status_code == 200
    for r in (c.post(F, json=ONE), c.put(F + "/4", json=ONE), c.post(F + "/send"), c.delete(F + "/4")):
        assert r.status_code == 403
