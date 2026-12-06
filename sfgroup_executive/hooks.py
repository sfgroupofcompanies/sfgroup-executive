app_name = "sfgroup_executive"
app_title = "SFGroup Executive"
app_publisher = "SF Group Limited"
app_description = "SF Group Executive dashboard inside ERPNext (figures via the SF Executive gateway)"
app_email = "data@sfgroup.co.tz"
app_license = "mit"

# A tile on the apps screen (/apps, and the app switcher on Frappe 16) that opens the dashboard directly. Only
# Executive Dashboard role holders see it.
add_to_apps_screen = [
	{
		"name": "sfgroup_executive",
		"logo": "/assets/sfgroup_executive/images/sf-executive-logo.png",
		"title": "SFGroup Executive",
		"route": "/app/executive-dashboard",
		"has_permission": "sfgroup_executive.api.has_app_permission",
	}
]

# The role that may open the Executive dashboard page. It is the whole of the access (16 Dec 2026): a role holder sees
# every company and every section. No account on the SF Executive gateway or the phone app is needed.
fixtures = [
	{"dt": "Role", "filters": [["name", "=", "Executive Dashboard"]]},
]

# Executive Dashboard role holders who open the desk home land on the dashboard, once per browser session.
app_include_js = "landing.bundle.js"

# Frappe 16 can skip this app's desk tile (its tile loop stops at another app's error), so make sure of it.
after_install = "sfgroup_executive.install.after_install"
after_migrate = "sfgroup_executive.install.after_migrate"
