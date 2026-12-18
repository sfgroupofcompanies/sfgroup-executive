import frappe
from frappe.tests.utils import FrappeTestCase

from sfgroup_executive import deploy, install


class TestInstall(FrappeTestCase):
	def test_every_record_the_dashboard_needs_exists(self):
		# The 18 Dec 2026 Koda install created only the role; this would have caught it.
		self.assertEqual(deploy.check_records(), [])

	def test_desk_tile_is_ensured_once(self):
		first = install.ensure_desktop_icon()
		second = install.ensure_desktop_icon()
		self.assertEqual(first, second)
		meta = frappe.get_meta("Desktop Icon") if frappe.db.exists("DocType", "Desktop Icon") else None
		if meta and meta.has_field("icon_type"):  # Frappe 16: an app tile pointing at the dashboard
			self.assertTrue(first)
			self.assertEqual(frappe.db.get_value("Desktop Icon", first, "link"), "/app/executive-dashboard")
			self.assertEqual(frappe.db.count("Desktop Icon", {"icon_type": "App", "app": "sfgroup_executive"}), 1)
		else:  # Frappe 15 has no app tiles
			self.assertIsNone(first)

	def test_desk_tile_comes_back_after_it_was_lost(self):
		if not install.ensure_desktop_icon():
			return  # Frappe 15
		frappe.db.delete("Desktop Icon", {"icon_type": "App", "app": "sfgroup_executive"})
		self.assertTrue(install.ensure_desktop_icon())

	def test_migrate_app_syncs_only_this_app_and_keeps_everything(self):
		deploy.migrate_app()
		self.assertEqual(deploy.check_records(), [])

	def test_hooks_run_the_tile_step(self):
		from sfgroup_executive import hooks
		self.assertEqual(hooks.after_install, "sfgroup_executive.install.after_install")
		self.assertEqual(hooks.after_migrate, "sfgroup_executive.install.after_migrate")
