// Which tabs a person's gateway sections allow (design 2026-12-05 §5.3). Overview and Finance draw the P&L;
// Operations draws billing and inventory, and is offered when either is allowed.
export function visibleTabs(sections) {
  const s = new Set(sections || []);
  const all = s.has("*");
  const tabs = [];
  if (all || s.has("pnl")) tabs.push("overview", "finance");
  if (all || s.has("billing") || s.has("inventory")) tabs.push("operations");
  return tabs;
}
