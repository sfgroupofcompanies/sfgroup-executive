from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from sfgroup_executive import api
from sfgroup_executive.tests.utils import ensure_test_users

KEY = "k" * 48


class TestApi(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		ensure_test_users()

	def setUp(self):
		s = frappe.get_single("SF Executive Settings")
		s.gateway_url = "https://gw.example.test"
		s.service_key = KEY
		s.timeout_s = 110
		s.save(ignore_permissions=True)
		frappe.set_user("exec@test.local")

	def tearDown(self):
		frappe.set_user("Administrator")

	def _failures_logged(self):
		return frappe.get_all("Error Log", filters={"method": ["like", "Executive dashboard: %"]}, fields=["method", "error"])

	def _forget_logged(self):
		frappe.db.delete("Error Log", {"method": ["like", "Executive dashboard: %"]})
		for code in api.LOGGED:
			frappe.cache.delete(frappe.cache.make_key(api.LOG_PREFIX + code))

	@patch("sfgroup_executive.gateway_client.requests.get")
	def test_a_refused_key_is_logged_once_without_key_or_person(self, get):
		self._forget_logged()
		get.return_value.status_code = 401
		get.return_value.json.return_value = {"detail": "service_key_rejected"}
		for part in ("pnl", "billing", "ops"):
			out = api.get_kpis("SEL", "2026-11-01", "2026-11-30", part=part)
			self.assertEqual(out["errors"][0]["code"], "service_key_rejected")
		rows = self._failures_logged()
		self.assertEqual([r.method for r in rows], ["Executive dashboard: service_key_rejected"])
		self.assertIn("Read: kpis", rows[0].error)
		self.assertNotIn(KEY, rows[0].error)
		self.assertNotIn("exec@test.local", rows[0].error)

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_other_kinds_are_logged_too_but_good_answers_and_refused_access_are_not(self, fetch):
		self._forget_logged()
		fetch.return_value = {"sections": {"pnl": [{"code": "revenue", "value": 1}]}, "errors": []}
		api.get_kpis("SEL", "2026-11-01", "2026-11-30")
		fetch.return_value = {"errors": [{"code": "forbidden", "message": "x"}]}
		api.get_kpis("SEL", "2026-11-01", "2026-11-30")
		self.assertEqual(self._failures_logged(), [])
		fetch.return_value = {"errors": [{"code": "upstream_timeout", "message": "x"}]}
		api.get_port("SEL", "2026-11-01", "2026-11-30")
		self.assertEqual(len(self._failures_logged()), 1)

	@patch("sfgroup_executive.gateway_client.requests.get")
	def test_a_name_with_a_curly_apostrophe_can_read(self, get):
		get.return_value.status_code = 200
		get.return_value.json.return_value = {"sections": {}}
		frappe.db.set_value("User", "exec@test.local", "full_name", "Asha N\u2019gasa")
		self.assertEqual(api.get_me(), {"sections": {}})
		self.assertEqual(get.call_args.kwargs["headers"]["X-Act-As-Name"], "Asha N'gasa")

	def test_the_default_wait_is_under_the_hosts_limit(self):
		# Frappe Cloud cuts a request at about 120 s; ours must give up first, so the page can say "Not updated".
		self.assertEqual(frappe.get_meta("SF Executive Settings").get_field("timeout_s").default, "110")

	def test_apps_screen_tile_only_for_role_holders(self):
		self.assertTrue(api.has_app_permission())
		frappe.set_user("plain@test.local")
		self.assertFalse(api.has_app_permission())

	def test_app_declares_its_apps_screen_tile(self):
		from sfgroup_executive import hooks
		tile = hooks.add_to_apps_screen[0]
		self.assertEqual(tile["name"], "sfgroup_executive")
		self.assertEqual(tile["route"], "/app/executive-dashboard")
		self.assertEqual(tile["has_permission"], "sfgroup_executive.api.has_app_permission")
		self.assertTrue(tile["logo"].startswith("/assets/sfgroup_executive/"))

	def test_requires_executive_role(self):
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, api.get_kpis, "SEL", "2026-11-01", "2026-11-30")

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_email_comes_from_session_not_args(self, fetch):
		fetch.return_value = {"sections": {}}
		api.get_kpis("SEL", "2026-11-01", "2026-11-30", part="pnl", email="boss@example.test")
		base, key, email, path, params, timeout = fetch.call_args.args
		self.assertEqual((base, key, email, path), ("https://gw.example.test", KEY, "exec@test.local", "kpis"))
		self.assertNotIn("email", params)
		self.assertEqual(params["part"], "pnl")
		self.assertEqual(timeout, 110)

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_full_name_comes_from_session_user(self, fetch):
		# 16 Dec 2026: the role is the whole access; the gateway greets the person by their ERPNext full name.
		fetch.return_value = {}
		api.get_me()
		self.assertEqual(fetch.call_args.kwargs["name"],
			frappe.db.get_value("User", "exec@test.local", "full_name") or "")

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_passes_answer_through(self, fetch):
		fetch.return_value = {"sections": {"pnl": [{"code": "revenue", "value": 1}]}, "errors": []}
		self.assertEqual(api.get_kpis("SEL", "2026-11-01", "2026-11-30"), fetch.return_value)

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_billing_currency_is_passed_only_as_tzs(self, fetch):
		# 18 Dec 2026: Billing Efficiency in USD or TZS. Only TZS is sent; anything else is the gateway's USD default.
		fetch.return_value = {}
		api.get_kpis("SEL", "2026-12-01", "2026-12-17", part="billing", currency="tzs")
		api.get_kpis("SEL", "2026-12-01", "2026-12-17", part="billing", currency="EUR")
		self.assertEqual([c.args[4]["currency"] for c in fetch.call_args_list], ["TZS", ""])
		from sfgroup_executive import gateway_client
		self.assertIn("currency", gateway_client.ALLOWED_PARAMS)

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_series_me_subsidiaries_paths(self, fetch):
		fetch.return_value = {}
		api.get_series("SEL", "2026-11-01", "2026-11-30", "day")
		api.get_me()
		api.get_subsidiaries()
		self.assertEqual([c.args[3] for c in fetch.call_args_list], ["kpis/series", "me", "subsidiaries"])

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_port_path_and_params(self, fetch):
		# Port (TANeSW) card: same role and act-as email, path kpis/port, the day picked on the chart as as_of.
		fetch.return_value = {"picture": {"at_port": 150}}
		api.get_port("SEL", "2026-12-01", "2026-12-06", grain="day", as_of="2026-12-04")
		base, key, email, path, params, timeout = fetch.call_args.args
		self.assertEqual((email, path), ("exec@test.local", "kpis/port"))
		self.assertEqual((params["grain"], params["as_of"]), ("day", "2026-12-04"))

	def test_port_needs_the_role(self):
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, api.get_port, "SEL", "2026-12-01", "2026-12-06")

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_port_containers_path_and_params(self, fetch):
		# The containers behind one port figure: same role and act-as email, path kpis/port/containers.
		fetch.return_value = {"containers": [], "total": 0}
		api.get_port_containers("SEL", "over_free", "2026-12-01", "2026-12-06", as_of="2026-12-04")
		base, key, email, path, params, timeout = fetch.call_args.args
		self.assertEqual((email, path), ("exec@test.local", "kpis/port/containers"))
		self.assertEqual((params["category"], params["as_of"]), ("over_free", "2026-12-04"))

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_port_containers_refuses_unknown_list(self, fetch):
		self.assertRaises(frappe.ValidationError, api.get_port_containers, "SEL", "everything", "2026-12-01", "2026-12-06")
		fetch.assert_not_called()

	def test_port_containers_needs_the_role(self):
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, api.get_port_containers, "SEL", "at_port", "2026-12-01", "2026-12-06")

	def test_client_allows_port_containers_path_and_category(self):
		from sfgroup_executive import gateway_client
		self.assertIn("kpis/port/containers", gateway_client.ALLOWED_PATHS)
		self.assertIn("category", gateway_client.ALLOWED_PARAMS)

	def test_client_allows_port_path_and_as_of(self):
		from sfgroup_executive import gateway_client
		self.assertIn("kpis/port", gateway_client.ALLOWED_PATHS)
		self.assertIn("as_of", gateway_client.ALLOWED_PARAMS)

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_not_configured(self, fetch):
		frappe.set_user("Administrator")
		frappe.db.set_single_value("SF Executive Settings", "gateway_url", "")
		frappe.set_user("exec@test.local")
		self.assertEqual(api.get_me()["errors"][0]["code"], "not_configured")
		fetch.assert_not_called()

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_administrator_without_email(self, fetch):
		frappe.set_user("Administrator")
		frappe.db.set_value("User", "Administrator", "email", "")
		out = api.get_me()
		self.assertEqual(out["errors"][0]["code"], "no_app_account")
		fetch.assert_not_called()
