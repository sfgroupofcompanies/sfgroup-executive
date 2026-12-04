import { test } from "node:test";
import assert from "node:assert/strict";
import { financeModel, formatRange, dayCount } from "../finance_model.js";

const c = (code, value, extra = {}) => ({ code, label: code, value, section: "pnl", ...extra });
// Invented figures that add up: a loss after a profitable earlier period.
const answer = (prev) => ({
  sections: { pnl: [c("revenue", 800.2e6), c("cogs", 700.1e6), c("gross_profit", 100.1e6, { margin_pct: 12.5 }),
    c("expenses", 250.4e6), c("net_profit", -150.3e6, { margin_pct: -18.8 })] },
  pnl_previous: prev, errors: [],
});
const PREV = { from: "2026-10-01", to: "2026-10-17", revenue: 900.5e6, cogs: 300e6, gross_profit: 600.5e6, expenses: 100.2e6, net_profit: 500.3e6 };

test("statement rows in phone order, costs in brackets", () => {
  const m = financeModel(answer(PREV));
  assert.deepEqual(m.rows.map((r) => r.code), ["revenue", "cogs", "gross_profit", "expenses", "net_profit"]);
  assert.deepEqual(m.rows.map((r) => r.name), ["Revenue", "Cost of goods sold", "Gross profit", "Other expenses", "Net loss"]);
  assert.equal(m.rows[1].shown, "(700.1M)");
  assert.equal(m.rows[0].shown, "800.2M");
  assert.equal(m.rows[4].shown, "−150.3M");
  assert.equal(m.rows[2].sub, "12.5% gross margin");
  assert.equal(m.rows[4].sub, "-18.8% net margin");
  assert.equal(m.loss, true);
});

test("change: % on a same-sign base, colour by better / worse, costs reversed", () => {
  const m = financeModel(answer(PREV));
  const rev = m.rows[0].change, cogs = m.rows[1].change;
  assert.deepEqual([rev.text, rev.better], ["▼ 11.1%", false]);
  assert.deepEqual([cogs.text, cogs.better], ["▲ 133%", false]);  // a cost that rose is worse; 100%+ has no decimal
});

test("a sign change shows the amount, not a percentage", () => {
  const net = financeModel(answer(PREV)).rows[4].change;
  assert.equal(net.text, "▼ 650.6M");
  assert.equal(net.better, false);
});

test("no previous period: no changes, no compare label", () => {
  const m = financeModel(answer(null));
  assert.ok(m.rows.every((r) => r.change === null));
  assert.equal(m.prevLabel, "");
});

test("prev label in the phone's range format", () => {
  assert.equal(financeModel(answer(PREV)).prevLabel, "Oct 1 – 17, 2026");
  assert.equal(formatRange("2026-09-01", "2026-10-31"), "Sep 1 – Oct 31, 2026");
  assert.equal(dayCount("2026-11-01", "2026-11-17"), 17);
});

test("waterfall columns: revenue down to net, loss below zero", () => {
  const w = financeModel(answer(PREV)).waterfall;
  assert.deepEqual(w.cols.map((x) => x.label), ["Revenue", "COGS", "Gross", "Expenses", "Net loss"]);
  assert.deepEqual([w.cols[1].from, w.cols[1].to], [100.1e6, 800.2e6]);
  assert.deepEqual([w.cols[4].from, w.cols[4].to, w.cols[4].kind], [0, -150.3e6, "loss"]);
  assert.ok(w.lo < 0 && w.hi >= 800.2e6);
  assert.ok(w.ticks.includes(0));
});

test("breakdown hidden when pnl_breakdown missing", () => {
  assert.equal(financeModel(answer(PREV)).breakdown, null);
  const withB = answer(PREV);
  withB.pnl_breakdown = { income: [], cogs: [{ account: "a", label: "Clearing", amount: 200e6, pct_of_revenue: 25.0 }], expenses: [] };
  assert.equal(financeModel(withB).breakdown.cogs[0].label, "Clearing");
});
