"""Calls the SF Executive gateway on behalf of the logged-in ERPNext user.

Plain Python on purpose (no frappe import) so it can be tested without a bench. api.py supplies the settings and the
session user's email; this module only sends the request and returns the gateway's JSON unchanged. Every failure
comes back as {"errors": [{"code", "message"}]} so the page shows "Not updated" instead of a Frappe error dialog.
"""
import unicodedata

import requests

ALLOWED_PATHS = ("kpis", "kpis/series", "kpis/port", "kpis/port/containers", "subsidiaries", "me")
ALLOWED_PARAMS = ("subsidiary", "from_date", "to_date", "part", "cargo_type", "freight", "currency", "monthly", "grain",
                  "as_of", "category", "force_refresh", "refresh_id")

MESSAGES = {
    "no_app_account": "No access yet — ask the administrator",
    "service_key_rejected": "The dashboard is not connected yet — ask the administrator",
    "too_many_attempts": "Too many attempts; try again in a few minutes",
    "forbidden": "This is not part of your access",
    "upstream_timeout": "ERPNext took too long to answer; try again",
    "upstream_error": "Figures could not be loaded; try again",
}


def error(code: str) -> dict:
    return {"errors": [{"code": code, "message": MESSAGES.get(code, MESSAGES["upstream_error"])}]}


# Characters a header cannot carry that have a plain equivalent; accents are handled by unicodedata.
PLAIN = str.maketrans({"\u2018": "'", "\u2019": "'", "\u02bc": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-",
                       "\u0141": "L", "\u0142": "l", "\u0110": "D", "\u0111": "d", "\u0131": "i"})


def header_name(name: str) -> str:
    """The full name as one line a request header can carry (Latin-1). The gateway only greets and logs with it, so a
    character that cannot be sent becomes its plain form, or "?", instead of failing every read (21 Dec 2026: a curly
    apostrophe in a name did)."""
    out = []
    for ch in unicodedata.normalize("NFC", " ".join((name or "").split())).translate(PLAIN):
        if not ch.isprintable():
            continue
        if ord(ch) > 255:
            ch = "".join(c for c in unicodedata.normalize("NFKD", ch) if ord(c) < 128) or "?"
        out.append(ch)
    return " ".join("".join(out).split())


def _detail(resp) -> str:
    try:
        body = resp.json()
    except ValueError:
        return ""
    return str(body.get("detail", "")) if isinstance(body, dict) else ""


def fetch(base_url: str, key: str, email: str, path: str, params: dict, timeout: float, name: str = "") -> dict:
    if path not in ALLOWED_PATHS:
        raise ValueError(f"path not allowed: {path}")
    # Neither can be sent in a header: a mis-pasted key, or an address the gateway would refuse anyway.
    if not key.isascii():
        return error("service_key_rejected")
    if not email.isascii():
        return error("no_app_account")
    clean = {k: params[k] for k in ALLOWED_PARAMS if k in params and params[k] not in (None, "")}
    headers = {"Authorization": f"Service {key}", "X-Act-As": email, "Accept": "application/json"}
    one_line = header_name(name)
    if one_line:
        headers["X-Act-As-Name"] = one_line
    try:
        resp = requests.get(f"{base_url.rstrip('/')}/api/v1/{path}", params=clean, headers=headers, timeout=timeout)
    except requests.Timeout:
        return error("upstream_timeout")
    except requests.RequestException:
        return error("upstream_error")

    if resp.status_code == 200:
        try:
            body = resp.json()
        except ValueError:
            return error("upstream_error")
        return body if isinstance(body, dict) else error("upstream_error")
    detail = _detail(resp)
    if resp.status_code == 401:
        return error("service_key_rejected")
    if resp.status_code == 403:
        return error("no_app_account" if detail in ("no_app_account", "act_as_missing") else "forbidden")
    if resp.status_code == 429:
        return error("too_many_attempts")
    if resp.status_code in (502, 503, 504):
        return error("upstream_timeout" if resp.status_code == 504 else "upstream_error")
    return error("upstream_error")
