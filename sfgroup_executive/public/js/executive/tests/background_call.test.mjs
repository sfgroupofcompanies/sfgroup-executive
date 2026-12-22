import test from "node:test";
import assert from "node:assert/strict";
import { createBackgroundCall, READ_EVENT } from "../background_call.js";

const API = "sfgroup_executive.api.";

// A fake server: start_read hands out ids, get_reads answers what `done` holds, timers run only when told to.
function rig({ startAnswer, started = false, takeOver = (id) => ({ answer: `direct ${id}` }) } = {}) {
  const calls = [];
  const done = {};
  let next = 0;
  const timers = [];
  const handlers = {};
  let clock = 0;
  const call = async (method, args) => {
    calls.push({ method, args });
    if (method === API + "start_read") return startAnswer !== undefined ? startAnswer : { id: `r${++next}` };
    if (method === API + "take_over") return takeOver(args.read_id);
    if (method === API + "get_reads") {
      const reads = {};
      for (const id of JSON.parse(args.ids)) reads[id] = id in done ? done[id] : { pending: true, started };
      return { reads };
    }
    return { direct: method };
  };
  const send = createBackgroundCall(call, {
    realtime: { on: (ev, f) => { handlers[ev] = f; } },
    setTimer: (f, ms) => { const t = { f, ms }; timers.push(t); return t; },
    clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    now: () => clock,
    waitMs: 10_000,
    queueWaitMs: 4_000,
  });
  const tick = async () => { const t = timers.shift(); if (t) { clock += t.ms; await t.f(); } await flush(); };
  return { send, calls, done, timers, handlers, tick, at: (ms) => { clock = ms; } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test("a gateway read is started in the background and its answer collected", async () => {
  const r = rig();
  const p = r.send(API + "get_kpis", { subsidiary: "SEL", part: "pnl" });
  await flush();
  assert.deepEqual(r.calls[0], { method: API + "start_read", args: { method: "get_kpis", args: JSON.stringify({ subsidiary: "SEL", part: "pnl" }) } });
  await r.tick(); // still running
  r.done.r1 = { answer: { ok: 1 } };
  await r.tick();
  assert.deepEqual(await p, { ok: 1 });
  assert.equal(r.timers.length, 0); // nothing left to collect
});

test("the live update collects at once, without waiting for the timer", async () => {
  const r = rig();
  const p = r.send(API + "get_series", {});
  await flush();
  r.done.r1 = { answer: { blocks: [] } };
  r.handlers[READ_EVENT]({ id: "r1" });
  assert.deepEqual(await p, { blocks: [] });
});

test("an update for a read nobody here started is ignored", async () => {
  const r = rig();
  r.send(API + "get_kpis", {});
  await flush();
  const before = r.calls.length;
  r.handlers[READ_EVENT]({ id: "someone-else" });
  await flush();
  assert.equal(r.calls.length, before);
});

test("several reads are collected in one call", async () => {
  const r = rig();
  const a = r.send(API + "get_kpis", { part: "pnl" });
  const b = r.send(API + "get_kpis", { part: "ops" });
  await flush();
  r.done.r1 = { answer: 1 };
  r.done.r2 = { answer: 2 };
  await r.tick();
  assert.deepEqual([await a, await b], [1, 2]);
  assert.equal(r.calls.filter((c) => c.method === API + "get_reads").length, 1);
});

test("an unknown or expired read ends as failed (null)", async () => {
  const r = rig();
  const p = r.send(API + "get_kpis", {});
  await flush();
  r.done.r1 = null;
  await r.tick();
  assert.equal(await p, null);
});

test("a read that never finishes ends as failed after the wait", async () => {
  const r = rig();
  const p = r.send(API + "get_kpis", {});
  await flush();
  r.at(10_001);
  await r.tick();
  assert.equal(await p, null);
});

test("no background queue: the answer made on the spot comes straight back", async () => {
  const r = rig({ startAnswer: { answer: { ok: "here" } } });
  assert.deepEqual(await r.send(API + "get_me", {}), { ok: "here" });
  assert.equal(r.timers.length, 0);
});

test("a failed start ends as failed", async () => {
  const r = rig({ startAnswer: null });
  assert.equal(await r.send(API + "get_kpis", {}), null);
});

test("saved copies and anything else go straight to the server", async () => {
  const r = rig();
  assert.deepEqual(await r.send(API + "get_saved", { requests: "[]" }), { direct: API + "get_saved" });
  assert.deepEqual(await r.send("frappe.client.get", {}), { direct: "frappe.client.get" });
  assert.equal(r.calls.some((c) => c.method === API + "start_read"), false);
});

test("without live updates the timer still collects", async () => {
  const calls = [];
  let n = 0;
  const timers = [];
  const send = createBackgroundCall(async (m, a) => {
    calls.push(m);
    if (m === API + "start_read") return { id: "x" };
    n++;
    return { reads: { x: n > 1 ? { answer: "late" } : { pending: true } } };
  }, { realtime: undefined, setTimer: (f) => { timers.push(f); return f; }, clearTimer: () => {} });
  const p = send(API + "get_kpis", {});
  await flush();
  await timers.shift()();
  await timers.shift()();
  assert.equal(await p, "late");
});

test("a read no worker has started is taken back and made directly", async () => {
  const r = rig();
  const p = r.send(API + "get_kpis", {});
  await flush();
  await r.tick(); // 1 s: queued, too early to take back
  assert.equal(r.calls.some((c) => c.method === API + "take_over"), false);
  await r.tick(); // 3 s
  await r.tick(); // 6 s: still queued -> take it back
  assert.equal(await p, "direct r1");
  assert.deepEqual(r.calls.filter((c) => c.method === API + "take_over").map((c) => c.args), [{ read_id: "r1" }]);
});

test("a read a worker is running is never taken back", async () => {
  const r = rig({ started: true });
  const p = r.send(API + "get_kpis", {});
  await flush();
  for (let i = 0; i < 4; i++) await r.tick();
  assert.equal(r.calls.some((c) => c.method === API + "take_over"), false);
  r.done.r1 = { answer: "from the worker" };
  await r.tick();
  assert.equal(await p, "from the worker");
});

test("taken back too late (a worker started it): keep waiting for the worker", async () => {
  const r = rig({ takeOver: () => ({ pending: true }) });
  const p = r.send(API + "get_kpis", {});
  await flush();
  for (let i = 0; i < 3; i++) await r.tick();
  assert.equal(r.calls.filter((c) => c.method === API + "take_over").length, 1);
  r.done.r1 = { answer: "worker" };
  await r.tick();
  assert.equal(await p, "worker");
  assert.equal(r.calls.filter((c) => c.method === API + "take_over").length, 1); // asked once only
});

test("a failed direct read ends as failed", async () => {
  const r = rig({ takeOver: () => null });
  const p = r.send(API + "get_kpis", {});
  await flush();
  for (let i = 0; i < 3; i++) await r.tick();
  assert.equal(await p, null);
});
