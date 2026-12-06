"""Whitelisted read methods for the Executive dashboard page (design 2026-12-05 §5.1).

Each method:
- requires the role "Executive Dashboard", which is the whole of the access: the gateway gives a role holder every
  company and every section (16 Dec 2026; no phone app account needed);
- takes the person's email and full name from the ERPNext session on the server (never from the browser);
- asks the SF Executive gateway with the read-only service key held in "SF Executive Settings";
- returns the gateway's answer unchanged, or {"errors": [...]} so the page shows "Not updated" instead of a traceback.

Background reads (22 Dec 2026). The page does not call those methods directly any more: it calls start_read, which
puts the read on the "long" background queue and answers at once, and then collects the answer with get_reads (the
job also tells the browser through Frappe's live updates). Before this, each read held one of the site's web workers
until the gateway answered, up to a minute on a period nobody had opened yet, so a few people opening the dashboard
could leave other ERPNext users waiting. The direct methods remain: start_read runs them, and the page falls back to
them only if the background queue cannot take a job.
"""
import hashlib
import json

import frappe

from sfgroup_executive import gateway_client

ROLE = "Executive Dashboard"
# Saved copies for an instant open (19 Dec 2026): the last good answer to each read, kept in the site's cache.
SAVED_PREFIX = "sfexec:saved:"
SAVED_TTL_S = 7 * 24 * 3600
SAVED_MAX_READS = 40
# Failures an administrator can act on: written to the Error Log, at most once per kind in LOG_EVERY_S, because one
# open of the page makes several reads that all fail for the same reason.
LOGGED = {
	"not_configured": "SF Executive Settings has no gateway address or no service key.",
	"service_key_rejected": "The gateway refused the service key. Check SF Executive Settings against the gateway's keys.",
	"upstream_timeout": "No answer in time: the gateway, or the company ERPNext behind it, was too slow.",
	"upstream_error": "The gateway could not be reached or could not read the figures.",
	"too_many_attempts": "The gateway is refusing reads for a few minutes: too many were made.",
}
LOG_PREFIX = "sfexec:logged:"
LOG_EVERY_S = 10 * 60
# Never part of a saved copy's name: a forced refresh of a view is still the same view.
NOT_IN_NAME = ("force_refresh", "refresh_id")


def _require_role():
	if ROLE not in frappe.get_roles():
		frappe.throw("The Executive dashboard is not part of your access.", frappe.PermissionError)


def has_app_permission() -> bool:
	"""Apps screen (hooks.add_to_apps_screen): show the SFGroup Executive tile only to Executive Dashboard holders."""
	return ROLE in frappe.get_roles()


def _saved_name(path: str, params: dict) -> str:
	"""The cache name of a saved copy: the read itself (path + its arguments), plus the person for "who you are"."""
	who = frappe.session.user if path == "me" else ""
	named = {k: v for k, v in sorted(params.items()) if k not in NOT_IN_NAME and v not in ("", None)}
	return SAVED_PREFIX + hashlib.sha256(json.dumps([path, who, named], sort_keys=True).encode()).hexdigest()


def _keep(path: str, params: dict, answer) -> None:
	# Only good answers: a failure must never replace the last good copy.
	if isinstance(answer, dict) and not answer.get("errors"):
		frappe.cache.set_value(_saved_name(path, params), {**answer, "_saved_at": frappe.utils.now()},
			expires_in_sec=SAVED_TTL_S)


def _log_failure(path: str, answer) -> None:
	"""One Error Log entry with the error code and the read's path. Never the key, the person, or any figure."""
	errors = answer.get("errors") if isinstance(answer, dict) else None
	for e in errors if isinstance(errors, list) else []:
		code = e.get("code") if isinstance(e, dict) else None
		if code not in LOGGED:
			continue
		# nx: only the first of several reads failing together gets to write
		if frappe.cache.set(frappe.cache.make_key(LOG_PREFIX + code), 1, ex=LOG_EVERY_S, nx=True):
			frappe.log_error(title=f"Executive dashboard: {code}",
				message=f"{LOGGED[code]}\n\nCode: {code}\nRead: {path}\n\nThe same problem is not logged again for {LOG_EVERY_S // 60} minutes.")


def _ask(path: str, params: dict) -> dict:
	answer = _ask_gateway(path, params)
	_log_failure(path, answer)
	if path in SAVED_PATHS:
		_keep(path, params, answer)
	return answer


def _ask_gateway(path: str, params: dict) -> dict:
	_require_role()
	settings = frappe.get_single("SF Executive Settings")
	key = settings.get_password("service_key", raise_exception=False) if settings.gateway_url else None
	if not settings.gateway_url or not key:
		return {"errors": [{"code": "not_configured",
			"message": "The dashboard is not connected yet — ask the administrator"}]}
	email, full_name = frappe.db.get_value("User", frappe.session.user, ["email", "full_name"]) or ("", "")
	email = (email or "").strip()
	if not email:
		return gateway_client.error("no_app_account")
	return gateway_client.fetch(settings.gateway_url, key, email, path, params, int(settings.timeout_s or 110),
		name=(full_name or "").strip())


@frappe.whitelist(methods=["GET", "POST"])
def get_me(**_ignored) -> dict:
	return _ask("me", _me_params())


def _me_params(**_ignored) -> dict:
	return {}


@frappe.whitelist(methods=["GET", "POST"])
def get_subsidiaries(**_ignored) -> dict:
	return _ask("subsidiaries", _me_params())


@frappe.whitelist(methods=["GET", "POST"])
def get_kpis(subsidiary: str, from_date: str, to_date: str, part: str = "", cargo_type: str = "", freight: str = "",
		monthly: int = 0, force_refresh: int = 0, refresh_id: str = "", currency: str = "", **_ignored) -> dict:
	return _ask("kpis", _kpis_params(subsidiary, from_date, to_date, part, cargo_type, freight, monthly, force_refresh,
		refresh_id, currency))


def _kpis_params(subsidiary: str, from_date: str, to_date: str, part: str = "", cargo_type: str = "", freight: str = "",
		monthly: int = 0, force_refresh: int = 0, refresh_id: str = "", currency: str = "", **_ignored) -> dict:
	return {
		"subsidiary": subsidiary, "from_date": from_date, "to_date": to_date, "part": part,
		"cargo_type": cargo_type, "freight": freight,
		# Billing Efficiency in TZS (18 Dec 2026); anything else is the gateway's default, USD.
		"currency": "TZS" if str(currency or "").upper() == "TZS" else "",
		"monthly": "true" if int(monthly or 0) else "", "force_refresh": "true" if int(force_refresh or 0) else "",
		"refresh_id": refresh_id,
	}


@frappe.whitelist(methods=["GET", "POST"])
def get_series(subsidiary: str, from_date: str, to_date: str, grain: str = "week", part: str = "pnl",
		cargo_type: str = "", force_refresh: int = 0, refresh_id: str = "", **_ignored) -> dict:
	return _ask("kpis/series", _series_params(subsidiary, from_date, to_date, grain, part, cargo_type, force_refresh,
		refresh_id))


def _series_params(subsidiary: str, from_date: str, to_date: str, grain: str = "week", part: str = "pnl",
		cargo_type: str = "", force_refresh: int = 0, refresh_id: str = "", **_ignored) -> dict:
	return {
		"subsidiary": subsidiary, "from_date": from_date, "to_date": to_date, "grain": grain, "part": part,
		"cargo_type": cargo_type, "force_refresh": "true" if int(force_refresh or 0) else "", "refresh_id": refresh_id,
	}


@frappe.whitelist(methods=["GET", "POST"])
def get_port(subsidiary: str, from_date: str, to_date: str, grain: str = "day", as_of: str = "",
		force_refresh: int = 0, refresh_id: str = "", **_ignored) -> dict:
	"""Port (TANeSW) card: boxes at the port per block and the dwell picture as of a day (the gateway's /kpis/port)."""
	return _ask("kpis/port", _port_params(subsidiary, from_date, to_date, grain, as_of, force_refresh, refresh_id))


def _port_params(subsidiary: str, from_date: str, to_date: str, grain: str = "day", as_of: str = "",
		force_refresh: int = 0, refresh_id: str = "", **_ignored) -> dict:
	return {
		"subsidiary": subsidiary, "from_date": from_date, "to_date": to_date, "grain": grain, "as_of": as_of,
		"force_refresh": "true" if int(force_refresh or 0) else "", "refresh_id": refresh_id,
	}


PORT_LISTS = ("at_port", "free_ending", "over_free", "on_road")


@frappe.whitelist(methods=["GET", "POST"])
def get_port_containers(subsidiary: str, category: str, from_date: str, to_date: str, as_of: str = "", **_ignored) -> dict:
	"""The containers behind one port figure (the gateway's /kpis/port/containers, never cached): at the port,
	free days ending, over free days, or on the road, for the same period and moment as the port figures."""
	return _ask("kpis/port/containers", _port_list_params(subsidiary, category, from_date, to_date, as_of))


def _port_list_params(subsidiary: str, category: str, from_date: str, to_date: str, as_of: str = "", **_ignored) -> dict:
	if category not in PORT_LISTS:
		frappe.throw("Unknown container list.", frappe.ValidationError)
	return {"subsidiary": subsidiary, "category": category, "from_date": from_date, "to_date": to_date, "as_of": as_of}


# Reads that keep a saved copy, by the page method that makes them. Container lists are never cached anywhere.
SAVED_METHODS = {
	"get_me": ("me", _me_params),
	"get_subsidiaries": ("subsidiaries", _me_params),
	"get_kpis": ("kpis", _kpis_params),
	"get_series": ("kpis/series", _series_params),
	"get_port": ("kpis/port", _port_params),
}
SAVED_PATHS = {path for path, _ in SAVED_METHODS.values()}


@frappe.whitelist(methods=["GET", "POST"])
def get_saved(requests=None, **_ignored) -> dict:
	"""The last good answers to several reads at once, from the site's cache, so the page can draw them straight away
	and swap in the live answers as they arrive. Never calls the gateway. `requests` = [{method, args}] using the same
	method names and arguments as the page's live reads; each answer is the saved copy (marked "_saved") or None."""
	_require_role()
	reqs = frappe.parse_json(requests) if requests else []
	if not isinstance(reqs, list) or len(reqs) > SAVED_MAX_READS:
		frappe.throw(f"Ask for at most {SAVED_MAX_READS} saved reads at once.", frappe.ValidationError)
	out = []
	for r in reqs:
		spec = SAVED_METHODS.get((r or {}).get("method")) if isinstance(r, dict) else None
		args = (r or {}).get("args") if isinstance(r, dict) else None
		if not spec or not isinstance(args, dict):
			out.append(None)
			continue
		path, params = spec
		try:
			name = _saved_name(path, params(**args))
		except TypeError:  # a read missing its required arguments has no saved copy
			out.append(None)
			continue
		got = frappe.cache.get_value(name)
		out.append({**got, "_saved": True} if isinstance(got, dict) else None)
	return {"saved": out}


# ---- background reads (22 Dec 2026) ------------------------------------------------------------------------------
# Every page read that goes to the gateway, by page method name. Container lists run in the background too, but are
# still never saved (they are not in SAVED_METHODS).
BACKGROUND_METHODS = {**SAVED_METHODS, "get_port_containers": ("kpis/port/containers", _port_list_params)}
READ_QUEUE = "long"  # the queue for slow jobs, so a dashboard read never delays email or other short jobs
READ_PREFIX = "sfexec:read:"
READ_TTL_S = 15 * 60  # an answer nobody collects is dropped after this
READ_EVENT = "sfexec_read"
READ_MAX_IDS = 40
JOB_EXTRA_S = 60  # the job may run this much longer than the gateway wait, so a slow read ends as "Not updated"
# 22 Dec 2026, seen on Koda: its one long-queue worker was busy for minutes with TANeSW sync jobs, so a dashboard read
# waited behind them. Reads are now queued at the front, and a read no worker has started yet can be taken back by the
# page (take_over) and made directly, as before background reads: never slower than holding a web worker.


def _read_key(read_id: str) -> str:
	return READ_PREFIX + read_id


def _held(read_id) -> dict | None:
	"""The read's record if it belongs to the person asking; None for an unknown, expired or someone else's read."""
	if not isinstance(read_id, str) or not read_id.isalnum() or len(read_id) > 64:
		return None
	held = frappe.cache.get_value(_read_key(read_id))
	return held if isinstance(held, dict) and held.get("owner") == frappe.session.user else None


@frappe.whitelist(methods=["POST"])
def start_read(method: str, args=None, **_ignored) -> dict:
	"""Put one page read on the background queue and answer at once with its id: {"id": ...}. If the queue cannot take
	the job, the read is made here instead and the answer comes back straight away: {"answer": ...}."""
	_require_role()
	spec = BACKGROUND_METHODS.get(method)
	if not spec:
		frappe.throw("Unknown read.", frappe.ValidationError)
	args = frappe.parse_json(args) if args else {}
	if not isinstance(args, dict):
		frappe.throw("The read's arguments must be an object.", frappe.ValidationError)
	path, build = spec
	try:
		params = build(**args)
	except TypeError:
		frappe.throw("The read is missing arguments.", frappe.ValidationError)
	read_id = frappe.generate_hash(length=32)
	frappe.cache.set_value(_read_key(read_id), {"owner": frappe.session.user, "state": "queued", "path": path,
		"params": params}, expires_in_sec=READ_TTL_S)
	timeout_s = int(frappe.db.get_single_value("SF Executive Settings", "timeout_s") or 110)
	try:
		frappe.enqueue("sfgroup_executive.api.run_read", queue=READ_QUEUE, timeout=timeout_s + JOB_EXTRA_S,
			at_front=True, read_id=read_id, read_path=path, read_params=params)
	except Exception:
		# No background queue (Redis down): read here, holding this worker, as the page did before.
		frappe.cache.delete_value(_read_key(read_id))
		return {"answer": _ask(path, params)}
	return {"id": read_id}


def run_read(read_id: str, read_path: str, read_params: dict) -> None:
	"""The background job: runs as the person who asked (Frappe sets the job's user), so the role check, the email sent
	to the gateway, the Error Log entry and the saved copy are exactly those of a direct read."""
	held = _held(read_id)
	if held is None or held.get("state") == "taken":
		return  # expired, not this person's, or the page already made it directly: nobody is waiting for it
	frappe.cache.set_value(_read_key(read_id), {**held, "state": "running"}, expires_in_sec=READ_TTL_S)
	try:
		answer = _ask(read_path, read_params)
	except frappe.PermissionError:
		answer = gateway_client.error("forbidden")
	except Exception:
		frappe.log_error(title="Executive dashboard: background read failed")
		answer = gateway_client.error("upstream_error")
	owner = frappe.session.user
	frappe.cache.set_value(_read_key(read_id), {"owner": owner, "answer": answer}, expires_in_sec=READ_TTL_S)
	frappe.publish_realtime(READ_EVENT, {"id": read_id}, user=owner)


@frappe.whitelist(methods=["GET", "POST"])
def get_reads(ids=None, **_ignored) -> dict:
	"""Answers to background reads: {"reads": {id: {"answer": ...} | {"pending": true} | null}}. null = unknown, expired
	or someone else's read (the page stops waiting for it). An answer is handed over once and then forgotten."""
	_require_role()
	ids = frappe.parse_json(ids) if ids else []
	if not isinstance(ids, list) or len(ids) > READ_MAX_IDS:
		frappe.throw(f"Ask for at most {READ_MAX_IDS} reads at once.", frappe.ValidationError)
	out = {}
	for read_id in ids:
		held = _held(read_id)
		if held is None:
			out[str(read_id)] = None
		elif "answer" in held:
			out[read_id] = {"answer": held["answer"]}
			frappe.cache.delete_value(_read_key(read_id))
		else:
			out[read_id] = {"pending": True, "started": held.get("state") == "running"}
	return {"reads": out}


@frappe.whitelist(methods=["POST"])
def take_over(read_id=None, **_ignored) -> dict:
	"""The page has waited and no worker has started this read: make it here (holding this web worker, as before
	background reads) and answer it. {"answer": ...}; {"pending": true} if a worker has started it meanwhile (keep
	waiting for it); {"answer": null} for an unknown or expired read."""
	_require_role()
	held = _held(read_id)
	if held is None:
		return {"answer": None}
	if "answer" in held:
		frappe.cache.delete_value(_read_key(read_id))
		return {"answer": held["answer"]}
	if held.get("state") == "running":
		return {"pending": True}
	frappe.cache.set_value(_read_key(read_id), {**held, "state": "taken"}, expires_in_sec=READ_TTL_S)
	return {"answer": _ask(held["path"], held["params"])}
