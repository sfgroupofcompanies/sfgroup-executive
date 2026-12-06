// Loaded on every desk page (hooks.app_include_js). Sends Executive Dashboard role holders to the dashboard: from the
// desk home once per browser session, from the Executive module every time. Everyone else is untouched.
import { shouldRedirect } from "./executive/landing_rule.js";

const FLAG = "sfexec:landed";

function check() {
  let done = false;
  try { done = sessionStorage.getItem(FLAG) === "1"; } catch (e) { done = true; }
  const roles = (frappe.boot && frappe.boot.user && frappe.boot.user.roles) || frappe.user_roles || [];
  if (shouldRedirect(frappe.get_route(), roles, done)) {
    try { sessionStorage.setItem(FLAG, "1"); } catch (e) { /* ignore */ }
    frappe.route_flags.replace_route = true;  // replace the entry, so Back does not bounce off the module again
    frappe.set_route("executive-dashboard");
  }
}

$(document).on("app_ready", () => {
  check();
  frappe.router && frappe.router.on && frappe.router.on("change", check);
});
