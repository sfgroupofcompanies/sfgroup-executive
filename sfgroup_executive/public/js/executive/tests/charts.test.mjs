import { test } from "node:test";
import assert from "node:assert/strict";
import { dialSvg, sparkSvg, netBarsSvg, waterfallSvg } from "../ui/charts.js";

const noBad = (svg) => assert.ok(!/NaN|undefined|Infinity/.test(svg), svg.slice(0, 200));

test("dial draws the share of target and prints the %", () => {
  const s = dialSvg({ pct: 46, color: "blue" });
  noBad(s);
  assert.match(s, /<svg/);
  assert.match(s, /46%/);
  assert.ok(!s.includes("sfx-over"));
});

test("dial over 100% draws a second pass from the left", () => {
  const s = dialSvg({ pct: 130, color: "green" });
  noBad(s);
  assert.match(s, /130%/);
  assert.ok(s.includes("sfx-over"));
});

test("dial with no figure shows a dash, no arc", () => {
  const s = dialSvg({ pct: null, color: "blue" });
  noBad(s);
  assert.match(s, />-</);
  assert.ok(!s.includes("sfx-arc"));
});

test("dial prints the given rate text instead of rounding it to a whole percent", () => {
  assert.match(dialSvg({ pct: 99.95, color: "green", text: "99.95%" }), />99\.95%</);
  assert.ok(!dialSvg({ pct: 99.6, color: "green", text: "99.6%" }).includes("100%"));
  assert.match(dialSvg({ pct: null, color: "green", text: "-" }), />-</);
});

test("spark: one point and many points, target line dashed", () => {
  noBad(sparkSvg({ run: [5], runTarget: [], w: 300, h: 80, color: "rev" }));
  const s = sparkSvg({ run: [1, 3, 2, 6], runTarget: [2, 4, 6, 8], w: 300, h: 80, color: "rev" });
  noBad(s);
  assert.ok(s.includes("stroke-dasharray"));
  assert.equal(sparkSvg({ run: [], runTarget: [], w: 300, h: 80, color: "rev" }), "");
});

test("net bars: a loss block sits below the zero line, the selected bar is marked", () => {
  const s = netBarsSvg({ values: [10, -5, 3], labels: ["1", "2", "3"], selected: 1, w: 600, h: 160 });
  noBad(s);
  assert.equal((s.match(/class="sfx-bar /g) || []).length, 3);
  assert.ok(s.includes("sfx-bar sfx-neg sfx-sel"));
});

test("waterfall: five columns, values escaped, no NaN with a loss", () => {
  const model = { hi: 750e6, lo: -250e6, step: 250e6, ticks: [-250e6, 0, 250e6, 500e6, 750e6],
    cols: [{ code: "revenue", label: "Revenue", from: 0, to: 700e6, kind: "total" }, { code: "cogs", label: "COGS", from: 100e6, to: 700e6, kind: "cost" },
      { code: "gross_profit", label: "Gross", from: 0, to: 100e6, kind: "subtotal" }, { code: "expenses", label: "Expenses", from: -150e6, to: 100e6, kind: "cost" },
      { code: "net_profit", label: "Net <loss>", from: 0, to: -150e6, kind: "loss" }] };
  const s = waterfallSvg(model, { w: 600, h: 220, short: (v) => String(Math.round(v / 1e6)) + "M" });
  noBad(s);
  assert.equal((s.match(/data-code=/g) || []).length, 5);
  assert.ok(s.includes("Net &lt;loss&gt;"));
});
