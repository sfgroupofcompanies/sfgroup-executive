import { test } from "node:test";
import assert from "node:assert/strict";
import { savedPlan, pickSaved } from "../saved.js";
import { kpiArgs, seriesArgs, portArgs } from "../loader.js";

const OV = { subsidiary: "SEL", from: "2026-12-01", to: "2026-12-19" };
const FO = { ...OV, cargo_type: "", freight: "", currency: "USD" };
const BASE = { ov: OV, ovPrev: { subsidiary: "SEL", from: "2026-11-01", to: "2026-11-19" }, grain: "day", fo: FO,
  foParts: ["pnl", "billing", "ops", "alloc"], portGrain: "day", cmp: { from: "2026-11-01", to: "2026-11-19" } };
const find = (plan, slot) => plan.find((x) => x.slot === slot);

test("every saved read asks with exactly the arguments of the live read it stands in for", () => {
  const plan = savedPlan(BASE);
  assert.deepEqual(find(plan, "ov:pnl").args, kpiArgs(OV, "pnl"));
  assert.deepEqual(find(plan, "ov:prev").args, kpiArgs(BASE.ovPrev, "pnl"));
  assert.deepEqual(find(plan, "ov:series").args, seriesArgs(OV, "day"));
  assert.deepEqual(find(plan, "fo:billing").args, kpiArgs(FO, "billing"));
  assert.deepEqual(find(plan, "fo:port").args, portArgs(FO, "day"));
  assert.deepEqual(find(plan, "cmp:ops").args, kpiArgs({ ...FO, ...BASE.cmp }, "ops"));
  assert.equal(find(plan, "fo:billing").method, "get_kpis");
});

test("start-up adds who you are and the company list; no port, comparison or trend when there is none", () => {
  const plan = savedPlan({ ...BASE, startup: true, portGrain: null, cmp: null, grain: null });
  assert.deepEqual(plan.slice(0, 2).map((x) => x.slot), ["me", "subs"]);
  assert.equal(find(plan, "fo:port"), undefined);
  assert.equal(find(plan, "cmp:billing"), undefined);
  assert.equal(find(plan, "ov:series"), undefined);
  assert.ok(plan.length <= 40);
});

test("no Overview reads without the P&L, and the TANeSW comparison only without a cargo filter", () => {
  const plan = savedPlan({ ...BASE, ov: null, fo: { ...FO, cargo_type: "Local" } });
  assert.equal(find(plan, "ov:pnl"), undefined);
  assert.equal(find(plan, "cmp:port"), undefined);
  assert.ok(find(savedPlan(BASE), "cmp:port"));
});

test("answers are matched to their slots; a missing or failed answer is left out", () => {
  const plan = savedPlan({ ...BASE, startup: true });
  const answers = plan.map((x, i) => (i === 0 ? { email: "a@b.c" } : i === 1 ? null : { errors: [{ code: "x" }] }));
  const got = pickSaved(plan, answers);
  assert.deepEqual(Object.keys(got), ["me"]);
  assert.deepEqual(pickSaved(plan, null), {});
});
