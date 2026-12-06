// Date logic behind the filter bar's period picker (6 Dec 2026): the calendar grid, choosing a range with two clicks,
// the quick picks, and the ‹ › arrows. A period is { kind: "month" | "quarter" | "year" | "custom", back, from, to },
// the same shape rules/overview.js `periodWindow` reads, so every figure still comes from the same windows.
import { fromIso, toIso } from "./rules/dates.js";
import { OV_MAX_BACK } from "./rules/overview.js";

export const MAX_DAYS = 366;

export const PRESETS = [
  { id: "this_month", label: "This month", kind: "month", back: 0 },
  { id: "last_month", label: "Last month", kind: "month", back: 1 },
  { id: "this_quarter", label: "This quarter", kind: "quarter", back: 0 },
  { id: "last_quarter", label: "Last quarter", kind: "quarter", back: 1 },
  { id: "this_year", label: "Year to date", kind: "year", back: 0 },
  { id: "last_year", label: "Last year", kind: "year", back: 1 },
];

/** The quick pick a period matches, or null (an older month, or a custom range). */
export function presetOf(p) {
  const m = PRESETS.find((x) => x.kind === p.kind && x.back === p.back);
  return m ? m.id : null;
}

/** Weeks of one month, Monday first; blank days are null. `month` is 0-based. */
export function monthGrid(year, month) {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const total = new Date(year, month + 1, 0).getDate();
  const cells = Array(lead).fill(null);
  for (let d = 1; d <= total; d++) cells.push(toIso(new Date(year, month, d)));
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function shiftMonth(year, month, by) {
  const d = new Date(year, month + by, 1);
  return [d.getFullYear(), d.getMonth()];
}

/** First click starts a range, the second ends it (a day before the start swaps them), a third starts again. */
export function pickDay(sel, iso) {
  if (!sel.from || sel.to) return { from: iso, to: null };
  return iso < sel.from ? { from: iso, to: sel.from } : { from: sel.from, to: iso };
}

const addDays = (iso, n) => { const d = fromIso(iso); return toIso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const daysIn = (from, to) => Math.round((fromIso(to).getTime() - fromIso(from).getTime()) / 86400000) + 1;

/** The period one step earlier (dir -1) or later (dir 1); null when that step is not possible. */
export function stepPeriod(p, dir, today = new Date()) {
  const t = toIso(today);
  if (p.kind !== "custom") {
    const back = p.back - dir;
    if (back < 0 || back > OV_MAX_BACK[p.kind]) return null;
    return { kind: p.kind, back, from: "", to: "" };
  }
  if (dir > 0 && p.to >= t) return null;
  const n = daysIn(p.from, p.to);
  const from = addDays(p.from, dir * n);
  let to = addDays(p.to, dir * n);
  if (to > t) to = t;
  return { kind: "custom", back: 0, from, to };
}

/** Why a chosen range cannot be applied, in plain words; null when it can. */
export function rangeError(from, to, today = new Date()) {
  if (!from || !to) return "Choose an end date too.";
  if (to > toIso(today)) return "Choose dates up to today.";
  if (daysIn(from, to) > MAX_DAYS) return `Choose at most ${MAX_DAYS} days.`;
  return null;
}
