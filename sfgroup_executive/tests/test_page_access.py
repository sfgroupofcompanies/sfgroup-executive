import frappe
from frappe.tests.utils import FrappeTestCase

from sfgroup_executive.tests.utils import ensure_test_users

ROLE = "Executive Dashboard"


class TestPageAccess(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		ensure_test_users()

	def tearDown(self):
		frappe.set_user("Administrator")

	def test_role_exists(self):
		self.assertTrue(frappe.db.exists("Role", ROLE))
		self.assertEqual(frappe.db.get_value("Role", ROLE, "desk_access"), 1)

	def test_settings_is_single_and_system_manager_only(self):
		meta = frappe.get_meta("SF Executive Settings")
		self.assertTrue(meta.issingle)
		self.assertEqual([p.role for p in meta.permissions], ["System Manager"])
		self.assertEqual(meta.get_field("service_key").fieldtype, "Password")

	def test_page_roles_are_executive_dashboard(self):
		roles = [r.role for r in frappe.get_doc("Page", "executive-dashboard").roles]
		self.assertEqual(roles, [ROLE])

	def test_plain_user_cannot_load_page(self):
		from frappe.desk.desk_page import get
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, get, "executive-dashboard")

	def test_exec_user_can_load_page(self):
		from frappe.desk.desk_page import get
		frappe.set_user("exec@test.local")
		self.assertEqual(get("executive-dashboard").name, "executive-dashboard")

	def test_gateway_url_must_be_https_except_on_this_machine(self):
		# The service key travels in a header: plain http is allowed only to a gateway on the same machine (local tests).
		s = frappe.get_doc("SF Executive Settings")
		for url in ("http://gateway.example.test", "http://localhost.evil.com", "ftp://x"):
			s.gateway_url = url
			self.assertRaises(frappe.ValidationError, s.validate)
		for url in ("https://gateway.example.test/", "http://localhost:8091", "http://127.0.0.1:8091"):
			s.gateway_url = url
			s.validate()
		self.assertEqual(s.gateway_url, "http://127.0.0.1:8091")

	def test_plain_user_cannot_read_settings(self):
		frappe.set_user("plain@test.local")
		self.assertFalse(frappe.has_permission("SF Executive Settings", "read"))
