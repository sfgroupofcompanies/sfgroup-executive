import { test } from "node:test";
import assert from "node:assert/strict";
import { PORT_LISTS, listDiffers, portListModel } from "../port_list_model.js";

const box = (o) => ({ container_no: "MSCU1234567", container_size: "40", vessel_name: "MSC ANNA", cargo_type: "Local", bl_no: "B1", ...o });

test("the four lists carry the phone's titles", () => {
  assert.deepEqual(Object.keys(PORT_LISTS), ["at_port", "free_ending", "over_free", "on_road"]);
  assert.equal(PORT_LISTS.over_free.title, "Over free days");
  assert.match(PORT_LISTS.free_ending.meaning, /2 free days or fewer/);
});

test("title names the list and the moment", () => {
  assert.equal(portListModel(null, "at_port", "now", true).title, "At the port, now");
});

test("loading while nothing has arrived", () => {
  assert.equal(portListModel(null, "at_port", "now", true).state, "loading");
});

test("a failed read is never shown as an empty list", () => {
  for (const resp of [null, { containers: null, errors: [{ code: "upstream_timeout" }] }]) {
    const m = portListModel(resp, "over_free", "now", false);
    assert.equal(m.state, "failed");
    assert.match(m.text, /did not answer/);
  }
});

test("an empty list says so", () => {
  const m = portListModel({ containers: [], total: 0 }, "on_road", "now", false);
  assert.equal(m.state, "empty");
  assert.match(m.text, /No containers/);
});

test("rows use the phone's container line and count the whole list", () => {
  const m = portListModel({ containers: [box({ days_over: 3 }), box({ container_no: "X2", days_over: 1 })], total: 2, truncated: false }, "over_free", "now", false);
  assert.equal(m.state, "rows");
  assert.equal(m.count, "2 containers");
  assert.equal(m.rows[0].title, "MSCU1234567 · 40");
  assert.equal(m.rows[0].value, "3 days over");
  assert.equal(m.rows[0].tone, "bad");
});

test("a cut list says how many are shown", () => {
  const m = portListModel({ containers: [box({ port_days: 4 })], total: 640, truncated: true }, "at_port", "now", false);
  assert.equal(m.count, "640 containers, the first 1 shown");
});

test("one container is singular", () => {
  assert.equal(portListModel({ containers: [box({ port_days: 1 })], total: 1 }, "at_port", "now", false).count, "1 container");
});

test("a live list with another count than the card asks for the card again (21 Dec 2026)", () => {
  const p = { on_road: 2, over_free_local: 1, over_free_transit: 0 };
  assert.equal(listDiffers({ containers: [box()], total: 1 }, p, "on_road"), true);
  assert.equal(listDiffers({ containers: [box(), box()], total: 2 }, p, "on_road"), false);
  assert.equal(listDiffers({ containers: [box()], total: 1 }, p, "over_free"), false);
  assert.equal(listDiffers({ containers: null, total: null }, p, "on_road"), false);
  assert.equal(listDiffers(null, p, "on_road"), false);
});
