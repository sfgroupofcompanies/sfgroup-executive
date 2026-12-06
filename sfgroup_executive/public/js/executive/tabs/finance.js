// Finance tab: the summarised P&L as a waterfall across the full width (the picture first), then the statement with
// one change column underneath (the detail).
import { h, tap, esc } from "../ui/dom.js";
import { card, pill, sectionTitle, skeleton } from "../ui/parts.js";
import { waterfallSvg } from "../ui/charts.js";
import { financeModel, formatRange } from "../finance_model.js";
import { explain } from "../rules/explain.js";
import { short, pctChange } from "../rules/kpi.js";
import { tzsShort, tzsExact } from "../rules/money.js";
import { vsLabel } from "../rules/compare.js";

function compareDetail(m, payload) {
  const p = m.prev, now = (code) => m.rows.find((r) => r.code === code).value;
  const row = (name, code, key) => {
    const c = pctChange(now(code), p[key]);
    return [name, `${tzsShort(now(code))} vs ${tzsShort(p[key])}${c === null ? "" : `  (${c >= 0 ? "▲" : "▼"} ${Math.abs(c).toFixed(0)}%)`}`];
  };
  return {
    title: `Compared with ${m.prevLabel}`, value: tzsShort(now("net_profit")), insight: `Net profit was ${tzsShort(p.net_profit)} for ${m.prevLabel}.`,
    rows: [row("Revenue", "revenue", "revenue"), row("Cost of goods sold", "cogs", "cogs"), row("Gross profit", "gross_profit", "gross_profit"),
      row("Operating expenses", "expenses", "expenses"), row("Net profit", "net_profit", "net_profit")],
    meaning: "The same dates one period earlier (a part month against the same days of the previous month; a whole month against the whole previous month). Same accounts as the Profit and Loss Statement.",
    source: "General Ledger (executive_kpis)",
  };
}

function openBreakdown(b, revenue) {
  const group = (title, lines) => lines && lines.length ? `<h4>${esc(title)}</h4><table class="sfx-explain-rows">${lines.map((l) =>
    `<tr><td>${esc(l.label)}</td><td class="sfx-num">${esc(tzsShort(l.amount))}</td><td class="sfx-num sfx-muted">${l.pct_of_revenue === null || l.pct_of_revenue === undefined ? "" : esc(l.pct_of_revenue.toFixed(1) + "% of revenue")}</td></tr>`).join("")}</table>` : "";
  const d = new frappe.ui.Dialog({ title: "Full breakdown", size: "large", fields: [{ fieldtype: "HTML", fieldname: "b",
    options: `<div class="sfx-explain"><p class="sfx-explain-insight">Revenue ${esc(tzsShort(revenue))}. Every cost account of the period, largest first.</p>${group("Cost of goods sold", b.cogs)}${group("Operating expenses", b.expenses)}<p class="sfx-explain-source">From the accounts in ERPNext</p></div>` }] });
  d.show();
}

export function renderFinance(ctx) {
  const payload = ctx.data.pnl;
  if (!payload) return h("div.sfx-stack", null, skeleton(300), skeleton(320));
  const m = financeModel(payload);
  const s = payload.sections;
  const wf = h("div.sfx-wf-wrap", { html: waterfallSvg(m.waterfall, { w: 1000, h: 280, short }) });
  wf.addEventListener("click", (e) => {
    const g = e.target && e.target.closest ? e.target.closest("[data-code]") : null;
    if (g) ctx.explain(explain(s, "pnl", g.getAttribute("data-code")));
  });
  // Hovering (or tabbing to) a bar shows its figure straight away; a click still opens the full explanation.
  const tip = h("div.sfx-tip", { role: "tooltip", hidden: true });
  wf.appendChild(tip);
  const rev = m.rows[0].value;
  const showTip = (g) => {
    const r = m.rows.find((x) => x.code === g.getAttribute("data-code"));
    if (!r) return;
    const share = r.code !== "revenue" && rev && r.value !== null ? `${(Math.abs(r.value) / rev * 100).toFixed(1)}% of revenue` : null;
    tip.replaceChildren(
      h("div.sfx-tip-name", null, r.name),
      h(`div.sfx-tip-value${r.tone ? ".sfx-neg-text" : ""}`, null, tzsExact(r.cost && r.value !== null ? -Math.abs(r.value) : r.value)),
      r.sub || share ? h("div.sfx-muted", null, r.sub || share) : null,
      r.change ? h("div", null, pill(r.change.text, r.change.better), h("span.sfx-muted", null, ` vs ${m.prevLabel}`)) : null,
      h("div.sfx-muted.sfx-small", null, "Click for the full explanation"));
    tip.hidden = false;
    const box = wf.getBoundingClientRect(), bar = g.querySelector("rect").getBoundingClientRect();
    const left = Math.min(Math.max(bar.left - box.left + bar.width / 2 - tip.offsetWidth / 2, 0), box.width - tip.offsetWidth);
    const above = bar.top - box.top - tip.offsetHeight - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above >= 0 ? above : bar.bottom - box.top + 8}px`;
  };
  const hideTip = () => { tip.hidden = true; };
  const barOf = (e) => (e.target && e.target.closest ? e.target.closest("[data-code]") : null);
  wf.addEventListener("mouseover", (e) => { const g = barOf(e); if (g) showTip(g); });
  wf.addEventListener("mouseout", (e) => { const g = barOf(e); if (g && !g.contains(e.relatedTarget)) hideTip(); });
  wf.addEventListener("focusin", (e) => { const g = barOf(e); if (g) showTip(g); });
  wf.addEventListener("focusout", hideTip);
  wf.addEventListener("keydown", (e) => {
    const g = barOf(e);
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); ctx.explain(explain(s, "pnl", g.getAttribute("data-code"))); }
  });

  const head = h("div.sfx-row.sfx-row-head", null, h("span", null, "TZS"),
    m.prev ? tap("sfx-vs", `Changes are against ${m.prevLabel}. Opens the comparison`, () => ctx.explain(compareDetail(m, payload)), vsLabel(m.prevLabel, ctx.view && formatRange(ctx.view.from, ctx.view.to))) : h("span"),
    h("span", null, ""));
  const rows = m.rows.map((r) => tap(`sfx-row${r.total ? ".sfx-total" : ""}${r.cost ? ".sfx-cost" : ""}${r.tone ? ".sfx-loss" : ""}`,
    `${r.name} ${r.shown}${r.sub ? ", " + r.sub : ""}. Opens details`, () => ctx.explain(explain(s, "pnl", r.code)),
    h("span.sfx-row-name", null, r.name, r.sub ? h("small", null, r.sub) : null),
    h("span.sfx-row-change", null, r.change ? pill(r.change.text, r.change.better) : ""),
    h("span.sfx-row-value", null, r.shown)));

  return h("div", null,
    sectionTitle("Profit and loss", "TZS"),
    h("div.sfx-stack", null,
      card("", wf),
      card("sfx-statement", head, rows,
        m.breakdown ? h("button.btn.btn-link.sfx-more", { type: "button", onclick: () => openBreakdown(m.breakdown, m.rows[0].value) }, "View full breakdown") : null)));
}
