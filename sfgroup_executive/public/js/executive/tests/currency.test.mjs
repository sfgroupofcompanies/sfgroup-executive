import { test } from "node:test";
import assert from "node:assert/strict";
import { createLoader, viewKey } from "../loader.js";
import { operationsModel } from "../operations_model.js";

// Billing Efficiency in USD or TZS (18 Dec 2026): the switch on the billing card, as on the phone.

const flush = () => new Promise((r) => setTimeout(r, 0));
const V = { subsidiary: "SEL", from: "2026-12-01", to: "2026-12-17", cargo_type: "", freight: "" };

test("tzs is sent on the billing read only, and is part of the view", async () => {
  const sent = [];
  const L = createLoader((method, args) => { sent.push(args); return new Promise(() => {}); });
  L.load({ ...V, currency: "TZS" }, ["pnl", "billing", "ops", "alloc"]);
  await flush();
  assert.deepEqual(sent.map((a) => [a.part, a.currency ?? ""]), [["pnl", ""], ["billing", "TZS"], ["ops", ""], ["alloc", ""]]);
  assert.notEqual(viewKey({ ...V, currency: "TZS" }), viewKey({ ...V, currency: "USD" }));
  assert.equal(viewKey({ ...V, currency: "USD" }), viewKey(V)); // USD keys are as before
});

const card = (code, value, ccy, formatted) => ({ code, label: code, value, currency: ccy, formatted, section: "billing" });
const billing = (ccy, k = 1) => [
  card("expected_billable", 1400000001.6 * k, ccy), card("eligible_waivers", -200000000.95 * k, ccy), card("net_expected_billing", 1200000000.65 * k, ccy),
  card("net_invoiced", 1200050000.65 * k, ccy), card("billing_variance", 0, ccy), card("collected_amount", 1199250000.65 * k, ccy),
  card("outstanding_amount", 800000 * k, ccy), card("billing_realization_rate", 100, null, "100.0%"), card("collection_realization_rate", 99.93, null, "99.93%"),
];
const answer = (cards) => ({ sections: { pnl: [], billing: cards, operations: [], anomalies: [] }, errors: [] });
const base = { prevPeriod: { from: "2026-11-01", to: "2026-11-17" }, cargo: "", days: 17, sections: ["*"] };

test("money is printed in the currency the cards came back in", () => {
  const m = operationsModel({ ...base, cur: answer(billing("TZS")), prev: answer(billing("TZS", 0.8)), currency: "TZS" });
  assert.equal(m.billing.ccy, "TZS");
  assert.equal(m.billing.short(m.billing.netExpected), "TZS 1.20B");
  assert.equal(m.billing.waiversText, "− TZS 200,000,000.95");
  assert.equal(m.billing.currencyNote, null);
  assert.ok(m.billing.compare && m.billing.compare.label.includes("TZS"));
});

test("an older script answers USD: say so, and print dollars", () => {
  const m = operationsModel({ ...base, cur: answer(billing("USD")), prev: null, currency: "TZS" });
  assert.equal(m.billing.ccy, "USD");
  assert.equal(m.billing.currencyNote, "TZS figures are not available from ERPNext yet, so these are in USD.");
  assert.ok(m.billing.short(m.billing.netExpected).startsWith("$"));
});

test("never compares USD with TZS", () => {
  const m = operationsModel({ ...base, cur: answer(billing("TZS")), prev: answer(billing("USD", 0.0004)), currency: "TZS" });
  assert.equal(m.billing.compare, null);
  assert.equal(m.billing.prevSameCcy, false);
});

// ---- the switch reads billing only (21 Dec 2026: it used to reload every card on the page) -------------------------

const PART_SEC = { pnl: "pnl", billing: "billing", ops: "operations", alloc: "operations" };
const fig = (part, value) => ({ sections: { [PART_SEC[part]]: [{ code: "x", value }] } });
const val = (L, part) => { const d = L.data()[part]; return d && d.sections[PART_SEC[part]][0].value; };
const ALL = ["pnl", "billing", "ops", "alloc"];
const TZS = { ...V, currency: "TZS" }, USD = { ...V, currency: "USD" };
function loaded() {
  const pending = [];
  const L = createLoader((method, args) => new Promise((resolve) => pending.push({ method, args, resolve })));
  return { L, pending };
}

test("switching currency reads billing alone and leaves the other figures on screen", async () => {
  const { L, pending } = loaded();
  L.load(USD, ALL);
  pending.forEach((p) => p.resolve(fig(p.args.part, `${p.args.part} usd`))); await flush();
  L.reload(TZS, "billing");
  assert.deepEqual(pending.slice(4).map((p) => [p.args.part, p.args.currency]), [["billing", "TZS"]]);
  assert.deepEqual(ALL.map((p) => val(L, p)), ["pnl usd", null, "ops usd", "alloc usd"]); // never dollars under TZS
  assert.equal(L.status(), "Updating");
  pending[4].resolve(fig("billing", "tzs")); await flush();
  assert.equal(val(L, "billing"), "tzs");
  assert.equal(L.status(), "Live");
});

test("reads still on their way when the currency changes are kept, except billing's", async () => {
  const { L, pending } = loaded();
  L.load(USD, ALL);
  const port = L.extra("get_port", {}), cmpUsd = L.extra("get_kpis", {}, "billing");
  L.reload(TZS, "billing");
  pending[1].resolve(fig("billing", "usd"));
  pending[2].resolve(fig("ops", "ops"));
  pending[4].resolve({ picture: 1 });
  pending[5].resolve(fig("billing", "usd before")); await flush();
  assert.equal(val(L, "ops"), "ops");
  assert.equal(val(L, "billing"), null);          // the dollar answer is dropped
  assert.deepEqual(await port, { picture: 1 });   // the port has no currency
  assert.equal(await cmpUsd, null);               // the dollar comparison is dropped too
});

test("switching back shows the kept billing figures at once", async () => {
  const { L, pending } = loaded();
  L.load(USD, ALL);
  pending.forEach((p) => p.resolve(fig(p.args.part, "usd"))); await flush();
  L.reload(TZS, "billing");
  pending[4].resolve(fig("billing", "tzs")); await flush();
  L.reload(USD, "billing");
  assert.equal(val(L, "billing"), "usd");
});

test("a failed currency switch says Not updated and keeps the other cards", async () => {
  const { L, pending } = loaded();
  L.load(USD, ALL);
  pending.forEach((p) => p.resolve(fig(p.args.part, "usd"))); await flush();
  L.reload(TZS, "billing");
  pending[4].resolve(null); await flush();
  assert.equal(L.status(), "Not updated");
  assert.equal(val(L, "billing"), null);
  assert.equal(val(L, "ops"), "usd");
});

test("a new period after a switch still drops every old answer", async () => {
  const { L, pending } = loaded();
  L.load(USD, ALL);
  L.reload(TZS, "billing");
  L.load({ ...TZS, from: "2026-11-01", to: "2026-11-30" }, ALL);
  pending.slice(0, 5).forEach((p) => p.resolve(fig(p.args.part, "old"))); await flush();
  assert.deepEqual(ALL.map((p) => val(L, p)), [null, null, null, null]);
});

test("a kept answer's re-ask stops when the currency changes, and starts again for the new one", async () => {
  const pending = [], timers = new Map(); let n = 0;
  const L = createLoader((method, args) => new Promise((resolve) => pending.push({ method, args, resolve })),
    { setTimeout: (f) => { timers.set(++n, f); return n; }, clearTimeout: (t) => timers.delete(t) });
  L.load(USD, ["ops", "billing"]);
  pending.forEach((p) => p.resolve({ ...fig(p.args.part, "old"), _stale: true })); await flush();
  assert.equal(timers.size, 2);
  L.reload(TZS, "billing");
  assert.equal(timers.size, 1);                    // the containers' re-ask goes on, the dollar one is gone
  pending[2].resolve({ ...fig("billing", "kept tzs"), _stale: true }); await flush();
  assert.equal(timers.size, 2);
  [...timers.values()].forEach((f) => f());
  assert.deepEqual(pending.slice(3).map((p) => [p.args.part, p.args.currency ?? ""]), [["ops", ""], ["billing", "TZS"]]);
  pending[3].resolve(fig("ops", "new")); pending[4].resolve(fig("billing", "new tzs")); await flush();
  assert.deepEqual([val(L, "ops"), val(L, "billing")], ["new", "new tzs"]);
});
