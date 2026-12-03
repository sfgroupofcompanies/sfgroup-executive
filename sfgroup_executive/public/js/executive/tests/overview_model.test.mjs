import { test } from "node:test";
import assert from "node:assert/strict";
import { overviewModel } from "../overview_model.js";

const card = (code, value) => ({ code, label: code, value, section: "pnl" });
const pnl = (rev, cogs, net, targets = {}) => ({
  sections: { pnl: [card("revenue", rev), card("cogs", cogs), card("gross_profit", rev - cogs), card("net_profit", net)] },
  pnl_targets: targets, errors: [], as_of: "2026-12-06T10:15:00",
});
const T = (target, extra = {}) => ({ target, carried: [], missing: [], months: [], ...extra });
const win = { label: "December 2026", prev: { label: "Nov 1 – 6" }, running: true };

test("revenue card carries change vs previous and target status", () => {
  const m = overviewModel({ cur: pnl(1000e6, 600e6, 210e6, { revenue: T(1000e6) }), prev: pnl(800e6, 500e6, 100e6), blocks: [], grain: "day", win });
  const rev = m.cards.find((c) => c.code === "revenue");
  assert.equal(rev.title, "Revenue");
  assert.equal(rev.valueText, "TZS 1.00B");
  assert.equal(rev.move, "▲ 25.0%");
  assert.equal(rev.better, true);
  assert.deepEqual([rev.status.kind, rev.status.text, rev.status.pct], ["on", "On target", 100]);
});

test("no target shows null target and no status", () => {
  const m = overviewModel({ cur: pnl(1000e6, 600e6, 210e6), prev: null, blocks: [], grain: "day", win });
  const rev = m.cards.find((c) => c.code === "revenue");
  assert.equal(rev.target, null);
  assert.equal(rev.targetText, "No target");
  assert.equal(rev.status.kind, null);
  assert.equal(rev.move, null);
});

test("a target covering part of the period is named, never compared", () => {
  const t = T(500e6, { missing: ["2026-11"], months: [{ month: "2026-11", target: null }, { month: "2026-12", target: 500e6 }] });
  const m = overviewModel({ cur: pnl(1000e6, 600e6, 210e6, { revenue: { ...t, target: null } }), prev: null, blocks: [], grain: "week", win });
  const rev = m.cards.find((c) => c.code === "revenue");
  assert.equal(rev.target, null);
  assert.equal(rev.status.kind, null);
});

test("cogs uses costStatus: under target is good, a rise is worse", () => {
  const m = overviewModel({ cur: pnl(1000e6, 600e6, 210e6, { cogs: T(700e6) }), prev: pnl(800e6, 500e6, 100e6), blocks: [], grain: "day", win });
  const cogs = m.cards.find((c) => c.code === "cogs");
  assert.equal(cogs.title, "Cost of goods sold");
  assert.equal(cogs.status.kind, "within");
  assert.equal(cogs.status.text, "Within target");
  assert.equal(cogs.better, false);  // cost went up against last period
});

test("net loss title when net_profit < 0", () => {
  const m = overviewModel({ cur: pnl(800.2e6, 700.1e6, -150.3e6), prev: null, blocks: [], grain: "day", win });
  const net = m.cards.find((c) => c.code === "net_profit");
  assert.equal(net.title, "Net loss");
  assert.equal(net.valueText, "TZS −150.3M");
  assert.equal(m.loss, true);
});

test("cards in phone order and a card with an error has no value", () => {
  const cur = pnl(1, 1, 1);
  cur.sections.pnl[0] = { code: "revenue", value: null, error: "gl_unreachable" };
  const m = overviewModel({ cur, prev: null, blocks: [], grain: "day", win });
  assert.deepEqual(m.cards.map((c) => c.code), ["revenue", "cogs", "net_profit"]);
  assert.equal(m.cards[0].value, null);
  assert.equal(m.cards[0].valueText, "-");
});

test("running totals per block come from the series blocks, unchanged", () => {
  const blocks = [
    { from: "2026-12-01", to: "2026-12-01", revenue: 100, net_profit: 10, cogs: 50 },
    { from: "2026-12-02", to: "2026-12-02", revenue: 50, net_profit: -5, cogs: 20 },
  ];
  const m = overviewModel({ cur: pnl(150, 70, 5), prev: null, blocks, grain: "day", win });
  assert.deepEqual(m.points.map((p) => p.revenue), [100, 150]);
  assert.deepEqual(m.points.map((p) => p.blockNet), [10, -5]);
  assert.equal(m.names.length, 2);
});
