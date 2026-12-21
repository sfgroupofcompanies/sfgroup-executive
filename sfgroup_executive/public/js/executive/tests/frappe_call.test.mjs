import test from "node:test";
import assert from "node:assert/strict";
import { frappeCall } from "../frappe_call.js";

// A fake frappe.call that answers the way Frappe's request.js does for each case.
const fake = (how) => ({ call(o) { setTimeout(() => how(o), 0); } });

test("an answer resolves to its message", async () => {
  assert.deepEqual(await frappeCall("m", {}, fake((o) => { o.callback({ message: { ok: 1 } }); o.always(); })), { ok: 1 });
});

test("a failure Frappe reports through error resolves null", async () => {
  assert.equal(await frappeCall("m", {}, fake((o) => { o.always(); o.error(); })), null);
});

test("a 401 or a known server exception (only always runs) still settles", async () => {
  assert.equal(await frappeCall("m", {}, fake((o) => o.always())), null);
});

test("the answer wins over always when Frappe calls both", async () => {
  assert.equal(await frappeCall("m", {}, fake((o) => { o.callback({ message: 7 }); o.always(); })), 7);
});

test("a call that throws resolves null", async () => {
  assert.equal(await frappeCall("m", {}, { call() { throw new Error("no frappe"); } }), null);
});
