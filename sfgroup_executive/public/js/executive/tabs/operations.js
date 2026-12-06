// Operations tab, in the order a container moves: the port (TANeSW) across the top, then Inventory movement
// (containers, left) and Billing efficiency (USD or TZS, right), each against the previous period, as on the phone.
import { h, tap } from "../ui/dom.js";
import { card, pill, sectionTitle, skeleton, notice } from "../ui/parts.js";
import { dialSvg } from "../ui/charts.js";
import { operationsModel } from "../operations_model.js";
import { explain } from "../rules/explain.js";
import { int } from "../rules/money.js";
import { rateText } from "../rules/kpi.js";
import { portBlock, taneswAllocDetail } from "../ui/port.js";

const detailRow = (label, value, onclick, tone) => tap("sfx-drow", `${label} ${value}`, onclick,
  h("span", null, label), h(`span.sfx-num${tone ? ".sfx-" + tone + "-text" : ""}`, null, value));

function sideBySide(title, label, rows, meaning, source) {
  return { title: `Compared with ${label}`, value: title, insight: null, rows: rows.map(([n, a, b]) => [n, `${a} vs ${b}`]), meaning, source };
}

// USD | TZS (18 Dec 2026): two buttons, the chosen one pressed. Only billing changes; the P&L is always TZS.
function currencySwitch(ctx) {
  return h("div.sfx-ccy", { role: "group", "aria-label": "Billing currency" },
    ["USD", "TZS"].map((c) => h("button.sfx-ccy-btn", {
      type: "button", "aria-pressed": String(ctx.currency === c),
      title: c === "USD" ? "Show billing in US dollars" : "Show billing in Tanzanian shillings",
      onclick: () => ctx.setCurrency(c),
    }, c)));
}

function billingCard(ctx, b, s, prevS, label) {
  const open = (code) => ctx.explain(explain(s, "billing", code));
  const usdShort = b.short, usdExact = b.exact;  // money in the currency the cards came back in
  const pv = (code) => { if (!b.prevSameCcy) return null; const c = (prevS && prevS.billing || []).find((x) => x.code === code); return c && typeof c.value === "number" ? c.value : null; };
  const fmt = (sec, code) => { const c = (sec && sec.billing || []).find((x) => x.code === code); return c && !c.error ? (c.formatted ?? String(c.value ?? "-")) : "-"; };
  const cmp = () => ctx.explain(sideBySide("Billing efficiency", label, [
    ["Net expected", usdShort(b.netExpected), usdShort(pv("net_expected_billing"))], ["Invoiced", usdShort(b.invoiced), usdShort(pv("net_invoiced"))],
    ["Collected", usdShort(b.collected), usdShort(pv("collected_amount"))], ["Outstanding", usdShort(b.outstanding), usdShort(pv("outstanding_amount"))],
    ["Billing realization", fmt(s, "billing_realization_rate"), fmt(prevS, "billing_realization_rate")],
    ["Collection realization", fmt(s, "collection_realization_rate"), fmt(prevS, "collection_realization_rate")],
  ], "The Billing Efficiency report for the same dates one period earlier, the same window the net profit comparison uses. Containers are counted by delivery date in both periods.", "Billing Efficiency report"));
  const dial = (title, pct, line, color, code) => tap("sfx-dialcol", `${title} ${rateText(pct)}, ${line}`, () => open(code),
    h("div.sfx-dial-title", null, title), h("div", { html: dialSvg({ pct, color, text: rateText(pct) }) }), h("div.sfx-muted", null, line));
  return card("",
    h("div.sfx-card-tools", null, currencySwitch(ctx)),
    b.currencyNote ? h("div.sfx-muted.sfx-small.sfx-ccy-note", null, b.currencyNote) : null,
    h("div.sfx-metric-title", null, "Net expected billing"),
    tap("sfx-big", `Net expected billing ${usdExact(b.netExpected)}`, () => open("net_expected_billing"), usdShort(b.netExpected)),
    h("div.sfx-metric-move", null, b.compare ? [pill(b.compare.text, b.compare.better, cmp, "Opens the comparison"), h("span.sfx-muted", null, ` vs ${b.compare.label}`)]
      : ctx.comparing.billing ? h("span.sfx-muted", null, `Comparing with ${label}…`) : null),
    h("div.sfx-dials", null,
      dial("Billed", b.billingRate, `${usdShort(b.invoiced)} invoiced`, "blue", "billing_realization_rate"),
      dial("Collected", b.collectionRate, `${usdShort(b.outstanding)} outstanding`, "green", "collection_realization_rate")),
    h("div.sfx-drows", null,
      detailRow("Expected billable charges", usdExact(b.expected), () => open("expected_billable")),
      detailRow("Eligible waivers", b.waiversText, () => open("eligible_waivers")),
      detailRow("Collected", usdExact(b.collected), () => open("collected_amount")),
      detailRow("Billing variance", b.varianceText, () => open("billing_variance"), b.variance >= 0 ? "pos" : "neg")),
    b.charges.length ? h("details.sfx-charges", null, h("summary", null, "By charge"),
      h("table.sfx-explain-rows", null, h("tr", null, h("th", null, "Charge"), h("th.sfx-num", null, "Net expected"), h("th.sfx-num", null, "Invoiced"), h("th.sfx-num", null, "Billed")),
        b.charges.map((c) => h("tr", null, h("td", null, c.label), h("td.sfx-num", null, usdShort(c.net_expected)), h("td.sfx-num", null, usdShort(c.invoiced)),
          h("td.sfx-num", null, c.billing_rate === null || c.billing_rate === undefined ? "-" : `${c.billing_rate}%`)))),
      h("div.sfx-muted.sfx-small", null, "Payments are recorded per container, not per charge, so collection is shown for all charges only.")) : null);
}

function inventoryCard(ctx, m, s, prevS, label) {
  const open = (code) => ctx.explain(explain(s, "operations", code));
  const pv = (code) => { const c = (prevS && prevS.operations || []).find((x) => x.code === code); return c && typeof c.value === "number" ? c.value : null; };
  const cmp = () => ctx.explain(sideBySide("Inventory movement", label, [
    [m.dials[0].title, int(m.dials[0].value), int(m.allocPrev)], ["Received", int(m.dials[1].value), int(pv("receiving"))],
    ["Delivered", int(m.delivered), int(pv("delivery"))], ["Diverted", int(m.diverted), int(pv("diverted"))],
  ], "The Inventory Movement report for the same dates one period earlier, the same window the net profit comparison uses. In yard is a count for today, so it has no earlier figure.", "Inventory Movement report"));
  const stat = (code, title, value, sub) => tap("sfx-stat", `${title} ${value}, ${sub}`, () => open(code), h("div.sfx-muted", null, title), h("div.sfx-stat-value", null, value), h("div.sfx-muted.sfx-small", null, sub));
  return card("",
    h("div.sfx-metric-title", null, "Target for the period"),
    h("div.sfx-big-static", null, int(m.target), h("span.sfx-muted", null, `  ·  ${ctx.days} day${ctx.days === 1 ? "" : "s"}`)),
    h("div.sfx-dials", null, m.dials.map((d) => tap("sfx-dialcol", `${d.title} ${d.pctText}, ${d.valueText}`,
      () => (d.code === "total_allocation" && m.allocSource === "tanesw" ? ctx.explain(taneswAllocDetail(ctx.port.data, m.erpAllocated, m.target)) : open(d.code)),
      h("div.sfx-dial-title", null, d.title), h("div", { html: dialSvg({ pct: d.pct, color: d.color, text: d.pctText }) }),
      h(`div.sfx-status.sfx-${d.tone}`, null, d.status), h("div.sfx-muted", null, d.valueText)))),
    h("div.sfx-metric-move", null, m.compare ? [pill(m.compare.text, null, cmp, "Opens the comparison"), h("span.sfx-muted", null, ` vs ${m.compare.label}`)]
      : ctx.comparing.inventory ? h("span.sfx-muted", null, `Comparing with ${label}…`) : null),
    h("div.sfx-stats", null,
      stat("delivery", "Delivered", int(m.delivered), "in the period"),
      stat("diverted", "Diverted", int(m.diverted), "in the period"),
      stat("stock_at_yard", "In yard", int(m.inYard), m.yardCapacity ? `today · of ${int(m.yardCapacity)}` : "today")),
    h("details.sfx-charges", null, h("summary", null, "View inventory detail"),
      m.split.length ? h("table.sfx-explain-rows", null, h("tr", null, h("th", null, ""), h("th.sfx-num", null, "Allocated"), h("th.sfx-num", null, "Received")),
        m.split.map((x) => h("tr", null, h("td", null, `${x.name} (${x.share} of target)`),
          h("td.sfx-num", null, x.allocated ? `${int(x.allocated.value)} of ${int(x.allocated.target)}` : "-"),
          h("td.sfx-num", null, x.received ? `${int(x.received.value)} of ${int(x.received.target)}` : "-"))))
        : h("div.sfx-muted.sfx-small", null, m.splitNote),
      h("div.sfx-muted.sfx-small", null, "Allocated counts containers by vessel arrival date. Received counts them by the day they entered the yard, so over long periods received can be higher than allocated.")));
}

export function renderOperations(ctx) {
  const cur = ctx.data.merged;
  const canB = ctx.can("billing"), canI = ctx.can("inventory");
  if (!canB && !canI) return notice("No operational reports on this account", "Your account does not include billing or inventory figures. Ask your administrator if you need them.");
  const m = operationsModel({ cur, prev: ctx.prev.merged, prevPeriod: ctx.prev.period, cargo: ctx.view.cargo_type, from: ctx.view.from, days: ctx.days, sections: ctx.sections,
    port: ctx.port.on ? ctx.port.data : null, portPrev: ctx.port.on ? ctx.port.prev : null, currency: ctx.currency });
  const label = m.prevLabel;
  const prevS = ctx.prev.merged ? ctx.prev.merged.sections : null;
  const s = cur ? cur.sections : null;
  return h("div", null,
    canI && ctx.port.on ? h("div.sfx-port-section", null, sectionTitle("Port · TANeSW", "containers"), portBlock(ctx.port.data, ctx.port.loading, ctx.explain, ctx.portList)) : null,
    h("div.sfx-grid2", null,
      canI ? h("div", null, sectionTitle("Inventory movement", "containers"), m.inventory ? inventoryCard(ctx, m.inventory, s, prevS, label) : skeleton(420)) : null,
      canB ? h("div", null, sectionTitle("Billing efficiency", m.billing ? m.billing.ccy : ctx.currency), m.billing ? billingCard(ctx, m.billing, s, prevS, label)
        : card("", h("div.sfx-card-tools", null, currencySwitch(ctx)), skeleton(360))) : null));
}
