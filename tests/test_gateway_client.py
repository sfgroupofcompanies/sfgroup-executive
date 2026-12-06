"""gateway_client is plain Python (no frappe), so these run with plain pytest:
    python -m pytest tests/test_gateway_client.py -q
"""
import importlib.util
from pathlib import Path

import pytest
import requests

_spec = importlib.util.spec_from_file_location("gateway_client", Path(__file__).resolve().parent.parent / "sfgroup_executive" / "gateway_client.py")
gc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gc)

BASE = "https://gw.example.test"
KEY = "k" * 48


class FakeResponse:
    def __init__(self, status=200, body=None, text=None, content_type="application/json"):
        self.status_code = status
        self._body = body
        self.text = text if text is not None else ""
        self.headers = {"Content-Type": content_type}

    def json(self):
        if self._body is None:
            raise ValueError("not json")
        return self._body


@pytest.fixture
def calls(monkeypatch):
    seen = []

    def install(response=None, exc=None):
        def fake_get(url, params=None, headers=None, timeout=None):
            seen.append({"url": url, "params": params, "headers": headers, "timeout": timeout})
            if exc:
                raise exc
            return response
        monkeypatch.setattr(gc.requests, "get", fake_get)
        return seen
    return install


def _fetch(path="kpis", params=None):
    return gc.fetch(BASE, KEY, "exec@example.test", path, params or {"subsidiary": "SEL"}, 30)


def test_sends_service_headers(calls):
    seen = calls(FakeResponse(body={"ok": 1}))
    _fetch()
    h = seen[0]["headers"]
    assert h["Authorization"] == f"Service {KEY}"
    assert h["X-Act-As"] == "exec@example.test"
    assert seen[0]["url"] == f"{BASE}/api/v1/kpis"
    assert seen[0]["timeout"] == 30


def test_base_url_trailing_slash(calls):
    seen = calls(FakeResponse(body={}))
    gc.fetch(BASE + "/", KEY, "e@x.co", "me", {}, 5)
    assert seen[0]["url"] == f"{BASE}/api/v1/me"


def test_passes_json_through_unchanged(calls):
    body = {"sections": {"pnl": [{"code": "revenue", "value": "TZS 1.2B"}]}, "errors": [], "nested": [1, {"a": None}]}
    calls(FakeResponse(body=body))
    assert _fetch() == body


def test_403_no_app_account_maps(calls):
    calls(FakeResponse(403, body={"detail": "no_app_account"}))
    out = _fetch()
    assert out["errors"][0]["code"] == "no_app_account"
    assert "administrator" in out["errors"][0]["message"]


def test_403_other_maps_to_forbidden(calls):
    calls(FakeResponse(403, body={"detail": "User does not have access permissions for subsidiary 'AKO'"}))
    assert _fetch()["errors"][0]["code"] == "forbidden"


def test_401_maps_to_service_key_rejected(calls):
    calls(FakeResponse(401, body={"detail": "service_key_rejected"}))
    assert _fetch()["errors"][0]["code"] == "service_key_rejected"


def test_429_maps(calls):
    calls(FakeResponse(429, body={"detail": "too_many_attempts"}))
    assert _fetch()["errors"][0]["code"] == "too_many_attempts"


def test_timeout_maps_to_error(calls):
    calls(exc=requests.Timeout("read timed out"))
    out = _fetch()
    assert out["errors"][0]["code"] == "upstream_timeout"


def test_connection_error_maps_to_error(calls):
    calls(exc=requests.ConnectionError("refused"))
    assert _fetch()["errors"][0]["code"] == "upstream_error"


def test_html_error_page_maps_to_error(calls):
    calls(FakeResponse(502, text="<html><body>Bad gateway</body></html>", content_type="text/html"))
    out = _fetch()
    assert out["errors"][0]["code"] == "upstream_error"
    assert "<" not in out["errors"][0]["message"]


def test_200_non_json_maps_to_error(calls):
    calls(FakeResponse(200, text="<html>oops</html>", content_type="text/html"))
    assert _fetch()["errors"][0]["code"] == "upstream_error"


def test_unknown_path_rejected():
    with pytest.raises(ValueError):
        gc.fetch(BASE, KEY, "e@x.co", "admin/users", {}, 5)


def test_unknown_params_dropped(calls):
    seen = calls(FakeResponse(body={}))
    _fetch(params={"subsidiary": "SEL", "email": "boss@x.co", "part": "pnl", "monthly": 1, "drop_me": "x"})
    assert seen[0]["params"] == {"subsidiary": "SEL", "part": "pnl", "monthly": 1}


def test_empty_params_dropped(calls):
    seen = calls(FakeResponse(body={}))
    _fetch(params={"subsidiary": "SEL", "cargo_type": "", "refresh_id": None})
    assert seen[0]["params"] == {"subsidiary": "SEL"}


def test_sends_erpnext_name_when_given(calls):
    # 16 Dec 2026: access comes from the ERPNext role; the gateway greets the person by their ERPNext full name.
    seen = calls(FakeResponse(body={}))
    gc.fetch(BASE, KEY, "exec@example.test", "me", {}, 5, name="Jane Doe")
    assert seen[0]["headers"]["X-Act-As-Name"] == "Jane Doe"


def test_no_name_header_without_name(calls):
    seen = calls(FakeResponse(body={}))
    _fetch()
    assert "X-Act-As-Name" not in seen[0]["headers"]


def test_name_header_is_one_line(calls):
    seen = calls(FakeResponse(body={}))
    gc.fetch(BASE, KEY, "exec@example.test", "me", {}, 5, name="Jane\r\nX-Evil: 1")
    assert seen[0]["headers"]["X-Act-As-Name"] == "Jane X-Evil: 1"


def test_missing_act_as_reads_as_no_access(calls):
    calls(FakeResponse(status=403, body={"detail": "act_as_missing"}))
    assert _fetch()["errors"][0]["code"] == "no_app_account"


@pytest.mark.parametrize("name, sent", [
    ("Asha N\u2019gasa", "Asha N'gasa"),
    ("\u0141ukasz Kowalski", "Lukasz Kowalski"),
    ("Zo\u00eb Nguy\u1ec5n", "Zo\u00eb Nguyen"),
    ("\u674e \u96f7", "? ?"),
    ("Asha\x00  N\tgasa ", "Asha N gasa"),
    ("\u2060", None),
])
def test_any_name_can_be_sent(calls, name, sent):
    # 21 Dec 2026: a full name outside Latin-1 made every read fail.
    seen = calls(FakeResponse(body={"ok": 1}))
    assert gc.fetch(BASE, KEY, "exec@example.test", "me", {}, 5, name=name) == {"ok": 1}
    got = seen[0]["headers"].get("X-Act-As-Name")
    assert got == sent
    requests.Request("GET", BASE, headers=seen[0]["headers"]).prepare()
    (got or "").encode("latin-1")


def test_a_key_or_email_no_header_can_carry_is_refused_not_a_crash(calls):
    seen = calls(FakeResponse(body={"ok": 1}))
    assert gc.fetch(BASE, "k\u2026k", "exec@example.test", "me", {}, 5)["errors"][0]["code"] == "service_key_rejected"
    assert gc.fetch(BASE, KEY, "ex\u00e9c@example.test", "me", {}, 5)["errors"][0]["code"] == "no_app_account"
    assert seen == []
