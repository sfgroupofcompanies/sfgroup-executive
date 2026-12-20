"""Saved copies for an instant open (19 Dec 2026).

Every good gateway answer is kept in the site's cache under the exact read it answers; get_saved hands several back
in one request and never calls the gateway, so the page can draw the last figures at once and swap in live ones.
"""
import json
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from sfgroup_executive import api
from sfgroup_executive.tests.utils import ensure_test_users

KPI = {"sections": {"pnl": [{"code": "revenue", "value": 1}]}, "as_of": "2026-12-19T08:00:00Z"}
NOV = {"subsidiary": "SEL", "from_date": "2026-11-01", "to_date": "2026-11-30", "part": "pnl", "monthly": 1}


def saved(*reqs):
	return api.get_saved(json.dumps([{"method": m, "args": a} for m, a in reqs]))["saved"]


class TestSaved(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		ensure_test_users()

	def setUp(self):
		s = frappe.get_single("SF Executive Settings")
		s.gateway_url = "https://gw.example.test"
		s.service_key = "k" * 48
		s.timeout_s = 110
		s.save(ignore_permissions=True)
		frappe.cache.delete_keys("sfexec:saved:")
		frappe.set_user("exec@test.local")

	def tearDown(self):
		frappe.set_user("Administrator")
		frappe.cache.delete_keys("sfexec:saved:")

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_good_answer_is_saved_and_handed_back_without_the_gateway(self, fetch):
		fetch.return_value = KPI
		api.get_kpis(**NOV)
		fetch.reset_mock()
		# A forced refresh of the same view finds the same saved copy.
		out = saved(("get_kpis", {**NOV, "force_refresh": 1, "refresh_id": "r1"}))
		fetch.assert_not_called()
		self.assertEqual(out[0]["sections"], KPI["sections"])
		self.assertTrue(out[0]["_saved"])

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_other_reads_have_no_saved_copy(self, fetch):
		fetch.return_value = KPI
		api.get_kpis(**NOV)
		out = saved(("get_kpis", {**NOV, "part": "billing"}), ("get_kpis", {**NOV, "to_date": "2026-11-29"}),
			("get_kpis", {**NOV, "monthly": 0}), ("get_kpis", {**NOV, "currency": "TZS", "part": "billing"}))
		self.assertEqual(out, [None, None, None, None])

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_failed_answer_is_not_saved_and_keeps_the_last_good_one(self, fetch):
		fetch.return_value = KPI
		api.get_kpis(**NOV)
		fetch.return_value = {"errors": [{"code": "upstream_timeout", "message": "x"}]}
		api.get_kpis(**NOV)
		self.assertEqual(saved(("get_kpis", NOV))[0]["sections"], KPI["sections"])

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_series_port_and_company_list_are_saved(self, fetch):
		fetch.return_value = {"pnl": [1], "blocks": [1], "subsidiaries": [{"code": "SEL"}]}
		args = {"subsidiary": "SEL", "from_date": "2026-11-01", "to_date": "2026-11-30", "grain": "week"}
		api.get_series(**args, part="pnl")
		api.get_port(**args)
		api.get_subsidiaries()
		out = saved(("get_series", {**args, "part": "pnl"}), ("get_port", args), ("get_subsidiaries", {}))
		self.assertTrue(all(o and o["_saved"] for o in out))

	@patch("sfgroup_executive.gateway_client.fetch")
	def test_who_you_are_is_saved_per_person(self, fetch):
		fetch.return_value = {"email": "exec@test.local", "sections": ["*"]}
		api.get_me()
		self.assertEqual(saved(("get_me", {}))[0]["email"], "exec@test.local")
		frappe.set_user("Administrator")
		frappe.db.set_value("User", "Administrator", "email", "admin@test.local")
		self.assertEqual(saved(("get_me", {})), [None])

	def test_container_lists_and_unknown_methods_are_never_served(self):
		out = saved(("get_port_containers", {"category": "at_port"}), ("frappe.client.get_list", {}))
		self.assertEqual(out, [None, None])

	def test_needs_the_role(self):
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, saved, ("get_kpis", NOV))

	def test_at_most_forty_reads_at_once(self):
		self.assertRaises(frappe.ValidationError, saved, *[("get_kpis", NOV)] * 41)
