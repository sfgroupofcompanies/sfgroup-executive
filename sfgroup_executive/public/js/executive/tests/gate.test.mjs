import { test } from "node:test";
import assert from "node:assert/strict";
import { createGate, MAX_READS } from "../gate.js";
import { createLoader, viewKey } from "../loader.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const API = "sfgroup_executive.api.";
function fake() {
  const sent = [];
  let open = 0, most = 0;
  const call = (method, args) => new Promise((resolve, reject) => {
    open++; most = Math.max(most, open);
    const end = (f) => (v) => { open--; f(v); };
    sent.push({ method, args, resolve: end(resolve), reject: end(reject) });
  });
  return { call, sent, most: () => most };
}

test("never more than 2 reads at once, and all of them are answered", async () => {
  const f = fake(), ask = createGate(f.call)("fo");
  const got = [];
  for (let i = 0; i < 14; i++) ask(API + "get_kpis", { i }).then((r) => got.push(r));
  assert.equal(f.sent.length, MAX_READS);
  for (let i = 0; i < 14; i++) { f.sent[i].resolve(i); await flush(); }
  assert.equal(f.most(), 2);
  assert.equal(MAX_READS, 2);
  assert.deepEqual(got, [...Array(14).keys()]);
});

test("a failed read gives its slot back", async () => {
  const f = fake(), ask = createGate(f.call, { max: 1 })("fo");
  const seen = [];
  ask("a", {}).catch(() => seen.push("failed"));
  ask("b", {}).then(() => seen.push("b"));
  f.sent[0].reject(new Error("500")); await flush();
  f.sent[1].resolve(1); await flush();
  assert.deepEqual(seen, ["failed", "b"]);
  const boom = createGate(() => { throw new Error("no frappe"); }, { max: 1 })("fo");
  await assert.rejects(boom("a", {}));
  await assert.rejects(boom("b", {}));
});

test("the same read for two tabs is sent once and answers both", async () => {
  const f = fake(), gate = createGate(f.call);
  const V = { subsidiary: "SEL", from: "2026-12-01", to: "2026-12-21" };
  const ov = createLoader(gate("ov")), fo = createLoader(gate("fo"));
  ov.load(V, ["pnl"]);
  fo.load({ ...V, cargo_type: "", freight: "", currency: "USD" }, ["pnl", "billing"]);
  assert.deepEqual(f.sent.map((x) => x.args.part), ["pnl", "billing"]);
  f.sent[0].resolve({ sections: { pnl: [{ code: "revenue", value: 5 }] } }); await flush();
  assert.equal(ov.data().pnl.sections.pnl[0].value, 5);
  assert.equal(fo.data().pnl.sections.pnl[0].value, 5);
  gate("ov")(API + "get_kpis", f.sent[0].args);  // answered already: a later ask is a new read
  assert.equal(f.sent.length, 3);
});

test("the tab on screen goes first, who-you-are before that, and saved copies never wait", async () => {
  let front = "fo";
  const f = fake(), gate = createGate(f.call, { max: 1, front: () => front });
  gate("ov")("busy", {});
  gate("ov")("ov1", {}); gate("fo")("fo1", {}); gate("fo")("fo2", {}); gate("page")(API + "get_me", {});
  gate("page")(API + "get_saved", {});
  assert.deepEqual(f.sent.map((x) => x.method), ["busy", API + "get_saved"]);
  const next = async (i) => { f.sent[i].resolve(1); await flush(); return f.sent.at(-1).method; };
  assert.equal(await next(0), API + "get_me");
  assert.equal(await next(2), "fo1");
  front = "ov";
  assert.equal(await next(3), "ov1");
  assert.equal(await next(4), "fo2");
});

test("changing the view forgets its reads that have not started, and only those", async () => {
  const f = fake(), gate = createGate(f.call, { max: 1 });
  const A = { subsidiary: "SEL", from: "2026-11-01", to: "2026-11-30" }, B = { ...A, from: "2026-10-01", to: "2026-10-31" };
  const L = createLoader(gate("fo"));
  let other = 0;
  L.load(A, ["pnl", "billing", "ops"]);
  gate("ov")("ov1", {}).then(() => other++);
  L.load(B, ["pnl"]);
  for (let i = 0; i < f.sent.length; i++) { f.sent[i].resolve({ sections: { pnl: [{ code: "revenue", value: i }] } }); await flush(); }
  assert.deepEqual(f.sent.map((x) => x.args.part || x.method), ["pnl", "ov1", "pnl"]);  // A's billing and ops never sent
  assert.equal(other, 1);
  assert.equal(L.currentKey(), viewKey(B));
  assert.equal(L.data().pnl.sections.pnl[0].value, 2);
});

test("reloading the same view never marks a forgotten read as failed", async () => {
  const f = fake(), L = createLoader(createGate(f.call, { max: 1 })("fo"));
  const V = { subsidiary: "SEL", from: "2026-11-01", to: "2026-11-30" };
  L.load(V, ["pnl", "billing"]);
  L.load(V, ["pnl", "billing"]);
  await flush();
  assert.equal(L.status(), "Updating");
  f.sent[0].resolve({ sections: { pnl: [{ code: "revenue", value: 1 }] } }); await flush();
  f.sent[1].resolve({ sections: { billing: [{ code: "x", value: 1 }] } }); await flush();
  assert.equal(L.status(), "Live");
  assert.equal(f.sent.length, 2);
});
