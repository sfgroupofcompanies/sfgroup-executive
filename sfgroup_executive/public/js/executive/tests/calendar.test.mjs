import { test } from "node:test";
import assert from "node:assert/strict";
import { monthGrid, pickDay, PRESETS, presetOf, stepPeriod, rangeError, shiftMonth } from "../calendar.js";

const TODAY = new Date(2026, 11, 6); // Sun Dec 6 2026

test("month grid starts on Monday with blanks before the 1st", () => {
  const g = monthGrid(2026, 11); // December 2026: the 1st is a Tuesday
  assert.equal(g[0].length, 7);
  assert.deepEqual(g[0].slice(0, 3), [null, "2026-12-01", "2026-12-02"]);
  assert.equal(g.flat().filter(Boolean).length, 31);
  assert.equal(g[g.length - 1].filter(Boolean).pop(), "2026-12-31");
});

test("two clicks make a range; a click before the start swaps; a third click starts again", () => {
  let s = pickDay({ from: null, to: null }, "2026-12-03");
  assert.deepEqual(s, { from: "2026-12-03", to: null });
  assert.deepEqual(pickDay(s, "2026-11-20"), { from: "2026-11-20", to: "2026-12-03" });
  s = pickDay(s, "2026-12-05");
  assert.deepEqual(s, { from: "2026-12-03", to: "2026-12-05" });
  assert.deepEqual(pickDay(s, "2026-12-01"), { from: "2026-12-01", to: null });
});

test("quick picks map to the period kinds the reports already use", () => {
  assert.deepEqual(PRESETS.map((p) => p.id), ["this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year"]);
  assert.equal(presetOf({ kind: "month", back: 1 }), "last_month");
  assert.equal(presetOf({ kind: "year", back: 0 }), "this_year");
  assert.equal(presetOf({ kind: "month", back: 3 }), null);
  assert.equal(presetOf({ kind: "custom", back: 0, from: "2026-12-01", to: "2026-12-03" }), null);
});

test("arrows step a month / quarter / year, never into the future or past the oldest", () => {
  assert.deepEqual(stepPeriod({ kind: "month", back: 0 }, -1, TODAY), { kind: "month", back: 1, from: "", to: "" });
  assert.equal(stepPeriod({ kind: "month", back: 0 }, 1, TODAY), null);
  assert.equal(stepPeriod({ kind: "year", back: 2 }, -1, TODAY), null);
});

test("arrows move a custom range by its own length and stop at today", () => {
  assert.deepEqual(stepPeriod({ kind: "custom", back: 0, from: "2026-11-24", to: "2026-11-30" }, -1, TODAY),
    { kind: "custom", back: 0, from: "2026-11-17", to: "2026-11-23" });
  assert.deepEqual(stepPeriod({ kind: "custom", back: 0, from: "2026-11-24", to: "2026-11-30" }, 1, TODAY),
    { kind: "custom", back: 0, from: "2026-12-01", to: "2026-12-06" });
  assert.equal(stepPeriod({ kind: "custom", back: 0, from: "2026-12-01", to: "2026-12-06" }, 1, TODAY), null);
});

test("range checks name the problem in plain words", () => {
  assert.equal(rangeError("2026-12-01", "2026-12-06", TODAY), null);
  assert.match(rangeError("2026-12-01", null, TODAY), /end date/);
  assert.match(rangeError("2025-01-01", "2026-12-06", TODAY), /366 days/);
  assert.match(rangeError("2026-12-01", "2026-12-09", TODAY), /today/);
});

test("month navigation crosses years", () => {
  assert.deepEqual(shiftMonth(2026, 0, -1), [2025, 11]);
  assert.deepEqual(shiftMonth(2026, 11, 1), [2027, 0]);
});
