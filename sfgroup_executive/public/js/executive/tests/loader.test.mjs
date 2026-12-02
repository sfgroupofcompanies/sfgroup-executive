import { test } from "node:test";
import assert from "node:assert/strict";
import { createLoader, viewKey, kpiArgs } from "../loader.js";

// A fake frappe.call: every call returns a promise the test resolves by hand, in any order.
function fakeCall() {
  const pending = [];
  const call = (method, args) => new Promise((resolve) => pending.push({ method, args, resolve }));
  return { call, pending };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const A = { subsidiary: "SEL", from: "2026-11-01", to: "2026-11-30", cargo_type: "", freight: "" };
const B = { ...A, from: "2026-10-01", to: "2026-10-31" };
const ok = (part) => ({ sections: { pnl: [{ code: "revenue", value: part }] }, errors: [], warnings: [] });

test("ignores_answer_for_old_view", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  const seen = [];
  L.onPart((key, part) => seen.push([key, part]));
  L.load(A, ["pnl"]);
  L.load(B, ["pnl"]);
  pending[0].resolve(ok("A"));          // A answers after the switch to B
  await flush();
  assert.deepEqual(seen, []);
  pending[1].resolve(ok("B"));
  await flush();
  assert.deepEqual(seen, [[viewKey(B), "pnl"]]);
  assert.equal(L.currentKey(), viewKey(B));
});

test("parts_render_as_they_arrive", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  const seen = [];
  L.onPart((_k, part) => seen.push(part));
  L.load(A, ["pnl", "ops", "alloc", "billing"]);
  assert.equal(pending.length, 4);
  assert.deepEqual(pending.map((p) => p.args.part), ["pnl", "ops", "alloc", "billing"]);
  for (const i of [2, 0, 3, 1]) { pending[i].resolve(ok(pending[i].args.part)); await flush(); }
  assert.deepEqual(seen, ["alloc", "pnl", "billing", "ops"]);
});

test("sends the view to the API, monthly with every part", () => {
  // The gateway's cache key includes monthly, and the pre-load and the phone read every part with it on:
  // a part asked for without it misses the pre-loaded copy and waits for ERPNext (19 Dec 2026: 13-107 s).
  const { call, pending } = fakeCall();
  createLoader(call).load({ ...A, cargo_type: "Local", freight: "FCL" }, ["pnl", "ops", "billing", "alloc"]);
  assert.equal(pending[0].method, "sfgroup_executive.api.get_kpis");
  assert.deepEqual(pending[0].args, { subsidiary: "SEL", from_date: "2026-11-01", to_date: "2026-11-30", part: "pnl",
    cargo_type: "Local", freight: "FCL", monthly: 1, force_refresh: 0, refresh_id: "" });
  assert.deepEqual(pending.map((x) => x.args.monthly), [1, 1, 1, 1]);
});

test("comparison reads use the same arguments as the view, so they share the pre-loaded copies", () => {
  const prev = { subsidiary: "SEL", from: "2026-10-01", to: "2026-10-30", cargo_type: "", freight: "" };
  assert.deepEqual(kpiArgs(prev, "ops"), { subsidiary: "SEL", from_date: "2026-10-01", to_date: "2026-10-30", part: "ops",
    cargo_type: "", freight: "", monthly: 1, force_refresh: 0, refresh_id: "" });
  assert.equal(kpiArgs({ ...prev, currency: "TZS" }, "billing").currency, "TZS");
  assert.equal(kpiArgs({ ...prev, currency: "TZS" }, "ops").currency, undefined);
  assert.equal(kpiArgs(prev, "pnl", { force: true, refreshId: "r1" }).force_refresh, 1);
});

test("force_refresh_shares_one_refresh_id", () => {
  const { call, pending } = fakeCall();
  createLoader(call).load(A, ["pnl", "ops", "alloc", "billing"], { force: true });
  const ids = new Set(pending.map((p) => p.args.refresh_id));
  assert.equal(ids.size, 1);
  assert.ok([...ids][0].length >= 8);
  assert.ok(pending.every((p) => p.args.force_refresh === 1));
});

test("errors_payload_sets_status_not_updated", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  assert.equal(L.status(), "Updating");
  pending[0].resolve({ errors: [{ code: "upstream_timeout", message: "ERPNext took too long to answer; try again" }] });
  await flush();
  assert.equal(L.status(), "Not updated");
  assert.equal(L.data().pnl, null);  // a failed read never stands in for figures
});

test("status is Live once every part answered cleanly", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl", "ops"]);
  pending[0].resolve(ok("pnl")); await flush();
  assert.equal(L.status(), "Updating");
  pending[1].resolve(ok("ops")); await flush();
  assert.equal(L.status(), "Live");
});

test("no_app_account_sets_access_state", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  pending[0].resolve({ errors: [{ code: "no_app_account", message: "No access yet — ask the administrator" }] });
  await flush();
  assert.equal(L.access(), "none");
  assert.equal(L.message(), "No access yet — ask the administrator");
});

test("a rejected call (network, server error) is Not updated, never thrown", async () => {
  const L = createLoader(() => Promise.reject(new Error("500")));
  L.load(A, ["pnl"]);
  await flush();
  assert.equal(L.status(), "Not updated");
});

test("renders_without_section", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["billing"]);
  pending[0].resolve({ sections: { pnl: [], billing: [], operations: [], anomalies: [] }, errors: [], access: { sections: ["inventory"] } });
  await flush();
  assert.equal(L.data().billing, null);
});

test("kept answer for the same view is shown at once and marked Updating on refresh", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  const seen = [];
  L.onPart((_k, part, payload) => seen.push([part, payload.sections.pnl[0].value]));
  L.load(A, ["pnl"]);
  pending[0].resolve(ok("first")); await flush();
  L.load(A, ["pnl"], { force: true });
  assert.equal(L.status(), "Updating");
  assert.deepEqual(L.data().pnl.sections.pnl[0].value, "first");
  pending[1].resolve(ok("second")); await flush();
  // first answer; the kept copy handed over again at once on refresh; then the fresh one
  assert.deepEqual(seen, [["pnl", "first"], ["pnl", "first"], ["pnl", "second"]]);
});

test("another view's kept answer is never shown", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  pending[0].resolve(ok("A")); await flush();
  L.load(B, ["pnl"]);
  assert.equal(L.data().pnl, null);
});

test("extra reads (previous period, series) resolve only while their view is current", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  const got = [];
  L.extra("sfgroup_executive.api.get_series", { part: "pnl" }).then((r) => got.push(r));
  L.load(B, ["pnl"]);
  pending[1].resolve({ blocks: [1] }); await flush();
  assert.deepEqual(got, [null]);  // A's extra answered after the switch: null, never A's figures
});

// ---- saved copies (19 Dec 2026, instant open) ----------------------------------------------------------------------
const fig = (part, v) => ({ sections: { [part === "pnl" ? "pnl" : part === "billing" ? "billing" : "operations"]: [{ code: "x", value: v }] } });

test("a saved copy shows at once and the live answer replaces it", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  const seen = [];
  L.onPart((k, p, payload) => seen.push(payload));
  L.load(A, ["pnl"]);
  L.prime(A, "pnl", { ...fig("pnl", 1), _saved: true });
  assert.equal(L.data().pnl.sections.pnl[0].value, 1);
  assert.equal(L.status(), "Updating");
  pending[0].resolve(fig("pnl", 2)); await flush();
  assert.equal(L.data().pnl.sections.pnl[0].value, 2);
  assert.equal(L.status(), "Live");
  assert.equal(seen.length, 2);
});

test("a saved copy never replaces a live answer that already arrived", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  pending[0].resolve(fig("pnl", 2)); await flush();
  L.prime(A, "pnl", { ...fig("pnl", 1), _saved: true });
  assert.equal(L.data().pnl.sections.pnl[0].value, 2);
});

test("a saved copy for another view, another part or without figures is ignored", () => {
  const { call } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  L.prime({ ...A, to: "2026-11-29" }, "pnl", fig("pnl", 1));
  L.prime(A, "billing", fig("billing", 1));
  L.prime(A, "pnl", { sections: {} });
  assert.equal(L.data().pnl, null);
  assert.equal(L.data().billing, null);
});

test("when the live read fails, the saved copy stays on screen as Not updated", async () => {
  const { call, pending } = fakeCall();
  const L = createLoader(call);
  L.load(A, ["pnl"]);
  L.prime(A, "pnl", fig("pnl", 1));
  pending[0].resolve(null); await flush();
  assert.equal(L.status(), "Not updated");
  assert.equal(L.data().pnl.sections.pnl[0].value, 1);
});

// Stale answers (20 Dec 2026): a kept copy is asked for again until the fresh one is in, like the phone.
function fakeTimers() {
  const due = [];
  return {
    timers: { setTimeout: (f) => { const t = { f, cleared: false }; due.push(t); return t; }, clearTimeout: (t) => { t.cleared = true; } },
    async tick() { const now = due.splice(0); for (const t of now) if (!t.cleared) t.f(); await flush(); },
    count: () => due.filter((t) => !t.cleared).length,
  };
}
const stale = (v) => ({ ...ok(v), _stale: true, as_of: "2026-12-20T23:02:00+03:00" });

test("a kept answer is asked for again and replaced by the fresh one", async () => {
  const { call, pending } = fakeCall();
  const T = fakeTimers();
  const L = createLoader(call, T.timers);
  L.load(A, ["pnl"]);
  pending[0].resolve(stale("old"));
  await flush();
  assert.equal(L.data().pnl.sections.pnl[0].value, "old");
  assert.equal(T.count(), 1);
  await T.tick();                                   // 15 s later: asked again
  assert.equal(pending.length, 2);
  assert.deepEqual(pending[1].args, kpiArgs(A, "pnl"));
  pending[1].resolve(stale("old"));                 // still kept: ask again, screen unchanged
  await flush();
  assert.equal(T.count(), 1);
  await T.tick();
  pending[2].resolve(ok("fresh"));
  await flush();
  assert.equal(L.data().pnl.sections.pnl[0].value, "fresh");
  assert.equal(L.data().pnl._stale, undefined);
  assert.equal(T.count(), 0);                       // nothing more to ask
});

test("re-asks stop after 12 tries and when the view changes", async () => {
  const { call, pending } = fakeCall();
  const T = fakeTimers();
  const L = createLoader(call, T.timers);
  L.load(A, ["pnl"]);
  pending[0].resolve(stale("old"));
  await flush();
  for (let i = 1; i <= 12; i++) { await T.tick(); pending[i].resolve(stale("old")); await flush(); }
  assert.equal(pending.length, 13);
  assert.equal(T.count(), 0);
  L.load(B, ["pnl"]);
  pending[13].resolve(stale("B"));
  await flush();
  assert.equal(T.count(), 1);
  L.load(A, ["pnl"]);                               // view changes again: B's re-ask is cancelled
  assert.equal(T.count(), 0);
});

test("a failed re-ask keeps the kept copy and tries again", async () => {
  const { call, pending } = fakeCall();
  const T = fakeTimers();
  const L = createLoader(call, T.timers);
  L.load(A, ["pnl"]);
  pending[0].resolve(stale("old"));
  await flush();
  await T.tick();
  pending[1].resolve(null);
  await flush();
  assert.equal(L.data().pnl.sections.pnl[0].value, "old");
  assert.equal(L.status(), "Live");                 // the loader answered; the page words a _stale answer "Updating"
  assert.equal(T.count(), 1);
});

test("a fresh answer starts no re-asks", async () => {
  const { call, pending } = fakeCall();
  const T = fakeTimers();
  const L = createLoader(call, T.timers);
  L.load(A, ["pnl"]);
  pending[0].resolve(ok("fresh"));
  await flush();
  assert.equal(T.count(), 0);
});
