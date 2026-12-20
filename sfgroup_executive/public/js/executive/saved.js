// Saved copies for an instant open (19 Dec 2026). The page's server keeps the last good answer
// to every read; on open (and on each change of view) the page asks for the saved copies of the reads it is about to
// make in ONE quick request (get_saved, never the gateway), draws them marked "Updating", and the live answers replace
// them as they arrive. Each saved read is built with the same helper as its live read, so the two can never differ
// (the 19 Dec slowness came from two clients asking the gateway with different arguments).
import { kpiArgs, seriesArgs, portArgs } from "./loader.js";

const KPI_PARTS = ["pnl", "billing", "ops", "alloc"];

/**
 * The reads to fetch saved copies for, in slots the page knows how to use.
 * s = { startup, ov: {subsidiary, from, to} | null, ovPrev, grain | null, fo: view, foParts, portGrain | null,
 *       cmp: {from, to} | null }
 */
export function savedPlan(s) {
  const out = [];
  const add = (slot, method, args) => out.push({ slot, method, args });
  if (s.startup) { add("me", "get_me", {}); add("subs", "get_subsidiaries", {}); }
  if (s.ov) {
    add("ov:pnl", "get_kpis", kpiArgs(s.ov, "pnl"));
    if (s.ovPrev) add("ov:prev", "get_kpis", kpiArgs(s.ovPrev, "pnl"));
    if (s.grain) add("ov:series", "get_series", seriesArgs(s.ov, s.grain));
  }
  for (const p of s.foParts || []) add(`fo:${p}`, "get_kpis", kpiArgs(s.fo, p));
  if (s.portGrain) add("fo:port", "get_port", portArgs(s.fo, s.portGrain));
  if (s.cmp) {
    const prev = { ...s.fo, from: s.cmp.from, to: s.cmp.to };
    for (const p of (s.foParts || []).filter((x) => x !== "pnl")) add(`cmp:${p}`, "get_kpis", kpiArgs(prev, p));
    if (s.portGrain && !s.fo.cargo_type) add("cmp:port", "get_port", portArgs(prev, s.portGrain));
  }
  return out;
}

/** get_saved's answers by slot; missing and failed answers are left out. */
export function pickSaved(plan, answers) {
  const got = {};
  if (!Array.isArray(answers)) return got;
  plan.forEach((x, i) => {
    const a = answers[i];
    if (a && typeof a === "object" && !(Array.isArray(a.errors) && a.errors.length)) got[x.slot] = a;
  });
  return got;
}

export { KPI_PARTS };
