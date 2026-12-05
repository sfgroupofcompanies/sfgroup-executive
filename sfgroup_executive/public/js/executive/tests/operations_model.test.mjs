import { test } from "node:test";
import assert from "node:assert/strict";
import { operationsModel } from "../operations_model.js";

const b = (code, value, formatted) => ({ code, label: code, value, formatted: formatted ?? String(value), section: "billing" });
const o = (code, value, target) => ({ code, label: code, value, target, section: "operations" });
const billing = (netExpected = 147200) => [
  b("expected_billable", 150000), b("eligible_waivers", -2800), b("net_expected_billing", netExpected, `$${netExpected}`),
  b("net_invoiced", 140000), b("billing_variance", -7200, "-$7,200.00"), b("collected_amount", 120000), b("outstanding_amount", 20000),
  b("billing_realization_rate", 95.1, "95.1%"), b("collection_realization_rate", 85.7, "85.7%"),
];
const ops = () => [
  o("total_allocation", 540, 1167), o("receiving", 1100, 1167), o("delivery", 980), o("diverted", 12), o("stock_at_yard", 1800, 2000),
  o("allocation_local", 320, 700), o("allocation_transit", 220, 467), o("received_local", 650, 700), o("received_transit", 450, 467),
];
const answer = (sections) => ({ sections: { pnl: [], billing: [], operations: [], anomalies: [], ...sections }, errors: [] });
const base = { from: "2026-11-01", to: "2026-11-10", cargo: "", days: 10 };

test("billing figures picked by code, rates as given", () => {
  const m = operationsModel({ ...base, cur: answer({ billing: billing() }), prev: null, sections: ["*"] });
  assert.equal(m.billing.netExpected, 147200);
  assert.equal(m.billing.billingRate, 95.1);
  assert.equal(m.billing.collectionRate, 85.7);
  assert.equal(m.billing.varianceText, "−$7,200.00");
  assert.equal(m.billing.waiversText, "− $2,800.00");
});

test("inventory dials: % of target with the phone's 100 / 80 bands", () => {
  const m = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: null, sections: ["*"] });
  const [alloc, rec] = m.inventory.dials;
  assert.equal(alloc.title, "Allocated");
  assert.equal(Math.round(alloc.pct), 46);
  assert.equal(alloc.status, "Behind target");
  assert.equal(rec.status, "Close to target");   // 1100 / 1167 = 94%
  assert.equal(m.inventory.target, 1167);
});

test("inventory dials print two decimals through the phone's targetRateText (18 Dec 2026)", () => {
  const m = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: null, sections: ["*"] });
  const [, rec] = m.inventory.dials;
  assert.equal(rec.pctText, "94.26%");              // 1100 / 1167 = 94.258%, not "94%"
});

test("inventory local/transit only in detail, and not under a cargo filter", () => {
  const m = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: null, sections: ["*"] });
  assert.deepEqual(m.inventory.split.map((x) => [x.name, x.share]), [["Local cargo", "60%"], ["Transit cargo", "40%"]]);
  const f = operationsModel({ ...base, cargo: "Local", cur: answer({ operations: [o("total_allocation", 300, 700), o("receiving", 600, 700)] }), prev: null, sections: ["*"] });
  assert.deepEqual(f.inventory.split, []);
  assert.match(f.inventory.splitNote, /cargo type is selected/);
});

test("comparison lines against the previous period", () => {
  const prev = answer({ billing: billing(100000), operations: [o("total_allocation", 500, 1100), o("receiving", 1000, 1100)] });
  const m = operationsModel({ ...base, cur: answer({ billing: billing(), operations: ops() }), prev, prevPeriod: { from: "2026-10-01", to: "2026-10-10" }, sections: ["*"] });
  assert.equal(m.billing.compare.text, "▲ 47.2%");
  assert.equal(m.billing.compare.better, true);
  assert.equal(m.billing.compare.label, "Oct 1 – 10, 2026 ($100.0K)");
  assert.equal(m.inventory.compare.text, "Allocated ▲ 8.0%  ·  Received ▲ 10.0%");
});

test("no comparison over 92 days", () => {
  const m = operationsModel({ ...base, from: "2026-01-01", to: "2026-06-30", days: 181, cur: answer({ billing: billing() }), prev: null, sections: ["*"] });
  assert.equal(m.compareAllowed, false);
  assert.equal(operationsModel({ ...base, cur: answer({}), prev: null, sections: ["*"] }).compareAllowed, true);
});

test("section absent when account lacks it", () => {
  const m = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: null, sections: ["inventory"] });
  assert.equal(m.billing, null);
  assert.ok(m.inventory);
  const n = operationsModel({ ...base, cur: answer({ billing: billing() }), prev: null, sections: ["billing"] });
  assert.equal(n.inventory, null);
});

test("no answer yet: both sections null, nothing throws", () => {
  const m = operationsModel({ ...base, cur: null, prev: null, sections: ["*"] });
  assert.equal(m.billing, null);
  assert.equal(m.inventory, null);
});

// Port (TANeSW), as on the phone (6 Dec 2026): the Allocated dial shows TANeSW's stored allocation against ERPNext's
// allocation target, compared with TANeSW's figure for the earlier window; ERPNext's figure under a cargo filter
// (the target splits 60/40, the TANeSW total does not) or when TANeSW has nothing stored.
const portAns = (totals) => ({ picture: { at_port: 150 }, allocation: { enabled: true, as_of: "2026-12-06 12:00", earliest_arrival: null,
  rows: totals.map((t, i) => ({ mrn: `M${i}`, total: t })) } });

test("Allocated dial uses TANeSW's stored total when there is one", () => {
  const m = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: answer({ operations: [o("total_allocation", 500), o("receiving", 1000)] }),
    prevPeriod: { from: "2026-10-01", to: "2026-10-10" }, sections: ["*"], port: portAns([400, 200]), portPrev: portAns([300]) });
  const [alloc] = m.inventory.dials;
  assert.equal(alloc.title, "Allocated (TANeSW)");
  assert.equal(alloc.value, 600);
  assert.equal(Math.round(alloc.pct), 51);           // 600 of ERPNext's 1,167 target
  assert.equal(m.inventory.allocSource, "tanesw");
  assert.equal(m.inventory.erpAllocated, 540);
  assert.match(m.inventory.compare.text, /^Allocated ▲ 100\.0%/); // 600 vs 300, both TANeSW
});

test("ERPNext's Allocated under a cargo filter or with nothing stored", () => {
  const withCargo = operationsModel({ ...base, cargo: "Local", cur: answer({ operations: ops() }), prev: null, sections: ["*"], port: portAns([400]) });
  assert.equal(withCargo.inventory.dials[0].title, "Allocated");
  assert.equal(withCargo.inventory.dials[0].value, 540);
  const empty = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: null, sections: ["*"], port: { picture: {}, allocation: { enabled: false, rows: [] } } });
  assert.equal(empty.inventory.dials[0].title, "Allocated");
  assert.equal(empty.inventory.allocSource, "erp");
});

test("no TANeSW Allocated comparison when the earlier window starts before TANeSW's records do", () => {
  // TANeSW allocation is stored from vessels arriving on Oct 11: October's total is incomplete, so "▲ 668%" would mislead.
  const early = { picture: {}, allocation: { enabled: true, as_of: "x", earliest_arrival: "2026-10-11", rows: [{ mrn: "A", total: 60 }] } };
  const m = operationsModel({ ...base, cur: answer({ operations: ops() }), prev: answer({ operations: [o("total_allocation", 500), o("receiving", 1000)] }),
    prevPeriod: { from: "2026-10-01", to: "2026-10-31" }, sections: ["*"], port: portAns([400]), portPrev: early });
  assert.equal(m.inventory.allocPrev, null);
  assert.doesNotMatch(m.inventory.compare.text, /Allocated/);
  assert.match(m.inventory.compare.text, /^Received/);
});

test("Allocated uses ERPNext when the period starts before TANeSW's records do (20 Dec 2026: Year read 4,000 vs 8,000)", () => {
  const fromJuly = { picture: {}, allocation: { enabled: true, as_of: "x", earliest_arrival: "2026-07-01", rows: [{ mrn: "A", total: 4000 }] } };
  const year = operationsModel({ ...base, from: "2026-01-01", cur: answer({ operations: ops() }), prev: null, sections: ["*"], port: fromJuly });
  assert.equal(year.inventory.allocSource, "erp");
  assert.equal(year.inventory.dials[0].title, "Allocated");
  assert.equal(year.inventory.dials[0].value, 540);
  const dec = operationsModel({ ...base, from: "2026-12-01", cur: answer({ operations: ops() }), prev: null, sections: ["*"], port: fromJuly });
  assert.equal(dec.inventory.allocSource, "tanesw");
  assert.equal(dec.inventory.dials[0].value, 4000);
});
