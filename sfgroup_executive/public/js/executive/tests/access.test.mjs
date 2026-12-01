import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleTabs } from "../access.js";

test("visibleTabs: inventory only gives Operations", () => {
  assert.deepEqual(visibleTabs(["inventory"]), ["operations"]);
});
test("visibleTabs: billing only gives Operations", () => {
  assert.deepEqual(visibleTabs(["billing"]), ["operations"]);
});
test("visibleTabs: pnl only gives Overview and Finance", () => {
  assert.deepEqual(visibleTabs(["pnl"]), ["overview", "finance"]);
});
test("visibleTabs: '*' or every section gives all three", () => {
  assert.deepEqual(visibleTabs(["*"]), ["overview", "finance", "operations"]);
  assert.deepEqual(visibleTabs(["pnl", "billing", "inventory"]), ["overview", "finance", "operations"]);
});
test("visibleTabs: nothing or missing gives nothing", () => {
  assert.deepEqual(visibleTabs([]), []);
  assert.deepEqual(visibleTabs(undefined), []);
});
