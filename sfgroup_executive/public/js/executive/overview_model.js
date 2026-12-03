// What the Overview tab shows, worked out from the gateway's answers only (the phone's OverviewScreen + TargetCard,
// same rules). Nothing here changes a figure: it picks cards, compares with the previous period and names the status.
import { pick, pctChange } from "./rules/kpi.js";
import { tzsShort, tzsExact, moveText } from "./rules/money.js";
import { blockName, blockTick, axisDate, costStatus, runningTotals, targetCoverage, targetStatus } from "./rules/overview.js";

const TITLES = { revenue: "Revenue", cogs: "Cost of goods sold" };
const COST_TEXT = { within: "Within target", near: "Near target", over: "Over target" };
const TARGET_TEXT = { on: "On target", close: "Close to target", behind: "Behind target", below: "Below zero" };
const COST_TONE = { within: "good", near: "warn", over: "bad" };
const TARGET_TONE = { on: "good", close: "warn", behind: "bad", below: "bad" };

export function value(payload, code) {
  const c = pick(payload && payload.sections, "pnl", code);
  return c && !c.error && typeof c.value === "number" ? c.value : null;
}

function cardModel(code, cur, prev) {
  const cost = code === "cogs";
  const v = value(cur, code);
  const p = prev ? value(prev, code) : null;
  const t = cur && cur.pnl_targets ? cur.pnl_targets[code] : undefined;
  const note = targetCoverage(t);
  const target = note ? null : (t && t.target != null ? t.target : null);
  const st = cost ? costStatus(v, target) : targetStatus(v, target);
  const up = v !== null && p !== null ? v - p >= 0 : null;
  return {
    code, cost,
    title: code === "net_profit" ? ((v ?? 0) < 0 ? "Net loss" : "Net profit") : TITLES[code],
    value: v, valueText: tzsShort(v), previous: p,
    move: moveText(v, p, tzsShort),
    better: up === null ? null : (cost ? !up : up),
    target, targetNote: note, targetText: note || (target === null ? "No target" : tzsShort(target)),
    status: {
      kind: st.kind, pct: st.pct,
      text: st.kind ? (cost ? COST_TEXT : TARGET_TEXT)[st.kind] : "",
      tone: st.kind ? (cost ? COST_TONE : TARGET_TONE)[st.kind] : "muted",
    },
  };
}

export function overviewModel({ cur, prev, blocks, grain }) {
  const cards = ["revenue", "cogs", "net_profit"].map((code) => cardModel(code, cur, prev));
  const points = runningTotals(blocks || [], grain);
  return {
    cards, points,
    names: points.map((b) => blockName(b.from, b.to, grain)),
    ticks: points.map((b) => blockTick(b.from, grain)),
    dates: points.map((b) => axisDate(b.from, grain)),
    loss: (value(cur, "net_profit") ?? 0) < 0,
  };
}

// The explanation drawers, worded as on the phone.
export function compareDetail(title, cur, prev, win) {
  const row = (name, code) => {
    const now = value(cur, code), then = prev ? value(prev, code) : null, c = pctChange(now, then);
    return [name, `${tzsShort(now)} vs ${tzsShort(then)}${c === null ? "" : `  (${c >= 0 ? "▲" : "▼"} ${Math.abs(c).toFixed(0)}%)`}`];
  };
  return {
    title: `${win.label} against ${win.prev.label}`, value: title, insight: null,
    rows: [row("Revenue", "revenue"), row("Cost of goods sold", "cogs"), row("Gross profit", "gross_profit"), row("Net profit", "net_profit")],
    meaning: win.running ? `Compared with the same days of the previous period (${win.prev.label}).`
      : `Compared with the whole previous period (${win.prev.label}).`,
    source: "From the accounts in ERPNext",
  };
}

export function targetDetail(card, cur) {
  const t = cur && cur.pnl_targets ? cur.pnl_targets[card.code] : undefined;
  const monthName = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const rows = [
    ["Actual", card.valueText],
    ["Target", !t || t.target == null ? "No target set" : `${tzsShort(t.target)}${card.targetNote ? " (part of the period)" : ""}`],
    ["Share of target", card.targetNote ? "Not compared: " + card.targetNote.charAt(0).toLowerCase() + card.targetNote.slice(1)
      : card.status.pct === null ? "-" : `${card.status.pct.toFixed(0)}%`],
  ];
  if (t && t.missing && t.missing.length && t.target !== null) rows.push(["Months with no target", t.missing.map(monthName).join(", ")]);
  if (t && t.carried && t.carried.length) rows.push(["Carried forward", t.carried.join(", ")]);
  return {
    title: `${card.title} against target`, value: card.valueText, insight: null, rows,
    meaning: card.code === "cogs" ? "What was budgeted for cost of goods sold over these dates. Spending at or below it is good."
      : card.code === "revenue" ? "The revenue Finance set as the target for these dates."
      : "The net profit target is 21% of the revenue target.",
    source: card.code === "cogs" ? "From the budgets in ERPNext" : "From the revenue targets in ERPNext",
  };
}

export function blockDetail(point, grain) {
  return {
    title: blockName(point.from, point.to, grain),
    value: tzsShort(point.blockRevenue),
    insight: `Revenue ${tzsExact(point.blockRevenue)} and ${point.blockNet < 0 ? "net loss" : "net profit"} ${tzsExact(point.blockNet)} in this ${grain}.`,
    rows: [["Revenue", tzsShort(point.blockRevenue)], ["Revenue target", point.blockRevenueTarget == null ? "No target" : tzsShort(point.blockRevenueTarget)],
      [point.blockNet < 0 ? "Net loss" : "Net profit", tzsShort(point.blockNet)], ["Net profit target", point.blockNetTarget == null ? "No target" : tzsShort(point.blockNetTarget)],
      ["Revenue to date", tzsShort(point.revenue)]],
    meaning: "The line adds up from the start of the period, so its last point is the figure at the top of the card.",
    source: "From the accounts in ERPNext",
  };
}
