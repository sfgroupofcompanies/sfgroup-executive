"""Install and update steps that Frappe does not do reliably for this app.

ensure_desktop_icon: Frappe 16 makes every app's desk tile in one loop (desktop_icon.create_desktop_icons_from_installed_apps)
that stops at the first error. On Koda another app's tile already existed, the loop stopped there and ours never came
(18 Dec 2026). So the app makes sure of its own tile after every install and migrate. Frappe 15 has no app tiles.
"""
import frappe

APP = "sfgroup_executive"


def after_install():
	ensure_desktop_icon()


def after_migrate():
	ensure_desktop_icon()


def ensure_desktop_icon() -> str | None:
	"""The dashboard's desk tile (Frappe 16 'Desktop Icon', icon_type App). Returns its name, or None where the site has
	no app tiles. Never touches another app's tile; leaves an existing tile of ours as it is."""
	if not frappe.db.exists("DocType", "Desktop Icon"):
		return None
	meta = frappe.get_meta("Desktop Icon")
	if not (meta.has_field("icon_type") and meta.has_field("app") and meta.has_field("link")):
		return None  # Frappe 15's Desktop Icon is the old module icon, not an app tile
	existing = frappe.db.get_value("Desktop Icon", {"icon_type": "App", "app": APP})
	if existing:
		return existing
	tile = frappe.get_hooks("add_to_apps_screen", app_name=APP)[0]
	title = frappe.get_hooks("app_title", app_name=APP)[0]
	if frappe.db.exists("Desktop Icon", {"label": title, "icon_type": "App"}):
		return None  # a tile with our name that belongs to something else: leave it alone
	last = frappe.db.sql("select max(idx) from `tabDesktop Icon` where icon_type = 'App'")[0][0] or 0
	icon = frappe.new_doc("Desktop Icon")
	icon.update({"label": title, "link_type": "External", "idx": last + 1, "icon_type": "App", "app": APP,
		"link": tile["route"], "logo_url": tile["logo"]})
	icon.insert(ignore_permissions=True)
	frappe.cache.delete_key("desktop_icons")
	return icon.name
