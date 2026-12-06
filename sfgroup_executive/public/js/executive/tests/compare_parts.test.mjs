import { test } from "node:test";
import assert from "node:assert/strict";
import { comparePartsToRead } from "../operations_model.js";

const all = () => true;

test("inventory arriving first does not stop the billing comparison", () => {
  // ops and alloc answer first (~12 s), billing later (~16 s): both comparisons must still be read.
  const first = comparePartsToRead({ days: 30, have: { ops: true, alloc: true }, can: all, asked: [] });
  assert.deepEqual(first, ["ops", "alloc"]);
  const later = comparePartsToRead({ days: 30, have: { ops: true, alloc: true, billing: true }, can: all, asked: first });
  assert.deepEqual(later, ["billing"]);
});

test("billing arriving first does not stop the inventory comparison", () => {
  const first = comparePartsToRead({ days: 30, have: { billing: true }, can: all, asked: [] });
  assert.deepEqual(first, ["billing"]);
  assert.deepEqual(comparePartsToRead({ days: 30, have: { billing: true, ops: true }, can: all, asked: first }), []);
  assert.deepEqual(comparePartsToRead({ days: 30, have: { billing: true, ops: true, alloc: true }, can: all, asked: first }), ["ops", "alloc"]);
});

test("nothing is read twice, beyond 92 days, or for a hidden section", () => {
  assert.deepEqual(comparePartsToRead({ days: 30, have: { billing: true }, can: all, asked: ["billing"] }), []);
  assert.deepEqual(comparePartsToRead({ days: 93, have: { billing: true, ops: true, alloc: true }, can: all, asked: [] }), []);
  const onlyInventory = (s) => s === "inventory";
  assert.deepEqual(comparePartsToRead({ days: 30, have: { billing: true, ops: true, alloc: true }, can: onlyInventory, asked: [] }), ["ops", "alloc"]);
});
