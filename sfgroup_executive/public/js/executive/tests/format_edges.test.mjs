import { test } from "node:test";
import assert from "node:assert/strict";
import { short, pick } from "../rules/kpi.js";

test("format handles null, strings and negatives", () => {
  assert.equal(short(null), "-");  // the phone's own "no figure" mark
  assert.equal(short(undefined), "-");
  assert.equal(short(-150500000), "−150.5M");  // true minus sign, as on the phone
  assert.ok(!short(-150500000).includes("NaN"));
  const sections = { billing: [{ code: "billing_card_6", label: "Variance", value: "-$1,200.00" }] };
  assert.equal(pick(sections, "billing", "billing_card_6").value, "-$1,200.00");
});
