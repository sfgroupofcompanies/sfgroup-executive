"""Update this app on a running site without `bench migrate` (used by scripts/deploy_koda.sh).

`bench migrate` re-checks every app on the site; on Koda that takes over half an hour and re-runs other apps' syncs
(icd_tz and tanesw_integration both ship a DocType named "TANeSW Container", and whichever migrates last wins). This
syncs sfgroup_executive only: its pending patches, DocTypes / pages / workspace, fixtures (the role), scheduled jobs,
and its desk tile. Run: bench --site <site> execute sfgroup_executive.deploy.migrate_app
"""
import frappe

APP = "sfgroup_executive"


def _forget_app_caches():
	# The module map and hooks are cached for the whole bench. A stale map made `install-app` sync nothing on Koda
	# (MISTAKES.md, 18 Dec 2026), so forget them before and after syncing.
	for key in ("app_hooks", "app_modules", "installed_app_modules", "module_app", "module_installed_app",
			"installed_apps", "all_apps"):
		frappe.cache.delete_value(key)


def _run_pending(patch_type):
	from frappe.modules.patch_handler import get_patches_from_app, run_single

	done = set(frappe.get_all("Patch Log", pluck="patch"))
	ran = []
	for patch in get_patches_from_app(APP, patch_type):
		if patch not in done:
			run_single(patch)
			ran.append(patch)
	return ran


def migrate_app():
	from frappe.core.doctype.scheduled_job_type.scheduled_job_type import sync_jobs
	from frappe.model.sync import sync_for
	from frappe.modules.patch_handler import PatchType
	from frappe.modules.utils import sync_customizations
	from frappe.utils.fixtures import sync_fixtures

	from sfgroup_executive.install import ensure_desktop_icon

	_forget_app_caches()
	frappe.flags.in_migrate = True
	try:
		pre = _run_pending(PatchType.pre_model_sync)
		sync_for(APP, force=True)
		post = _run_pending(PatchType.post_model_sync)
		sync_fixtures(APP)
		sync_customizations(APP)
		sync_jobs()
		tile = ensure_desktop_icon()
		frappe.db.commit()
	finally:
		frappe.flags.in_migrate = False
		_forget_app_caches()
	missing = check_records()
	if missing:
		frappe.throw("After the update these are missing: " + ", ".join(missing))
	print(f"migrated {APP}: patches {len(pre) + len(post)}, desk tile {tile or 'not used on this Frappe'}")


def check_records() -> list[str]:
	"""What the dashboard needs on the site; returns the missing ones (empty = all there)."""
	need = (("DocType", "SF Executive Settings"), ("Page", "executive-dashboard"), ("Workspace", "Executive"),
		("Role", "Executive Dashboard"))
	return [f"{dt} {name}" for dt, name in need if not frappe.db.exists(dt, name)]


def clear_caches():
	"""After new page files: forget the bundle index (assets.json, cached for the whole bench), every user's desk
	start-up data (it carries the bundle file names) and the desk tiles."""
	frappe.cache.delete_value("assets_json", shared=True)
	client_cache = getattr(frappe, "client_cache", None)
	if client_cache is not None:
		client_cache.delete_value("assets_json", shared=True)
	frappe.cache.delete_key("bootinfo")
	frappe.cache.delete_key("desktop_icons")
	print("caches cleared")
