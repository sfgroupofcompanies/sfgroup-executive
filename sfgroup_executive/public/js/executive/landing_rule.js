// People with the Executive Dashboard role land on the dashboard (design 2026-12-05 §5.3):
// - from the desk home, once per browser session, so they can still go back to /app;
// - from the Executive module (its workspace), every time: the module IS the dashboard (6 Dec 2026);
// - on Frappe 16, from the SFGroup Executive app's own front page (/desk/sfgroup-executive), every time (7 Dec 2026).
export const ROLE = "Executive Dashboard";
export const WORKSPACE = "executive";
export const APP_ROUTE = "sfgroup-executive";

export function shouldRedirect(route, roles, alreadyRedirected) {
  if (!(roles || []).includes(ROLE)) return false;
  const r = (route || []).filter((x) => x !== "" && x !== null && x !== undefined);
  if (r.length === 2 && r[0] === "Workspaces" && String(r[1]).toLowerCase() === WORKSPACE) return true;
  if (r.length === 1 && String(r[0]).toLowerCase() === APP_ROUTE) return true;
  if (alreadyRedirected) return false;
  return r.length === 0 || (r.length === 1 && r[0] === "Workspaces");
}
