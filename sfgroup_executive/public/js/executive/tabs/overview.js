// Overview tab: revenue, cost of goods sold and net profit side by side, each with the change against the previous
// period, its target and the running total; then net per day / week / month across the full width.
import { h, tap } from "../ui/dom.js";
import { card, pill, sectionTitle, skeleton } from "../ui/parts.js";
import { sparkSvg, netBarsSvg } from "../ui/charts.js";
import { overviewModel, compareDetail, targetDetail, blockDetail } from "../overview_model.js";
import { explain } from "../rules/explain.js";
import { tzsShort } from "../rules/money.js";

const LINE = { revenue: "rev", cogs: "cogs", net_profit: "net" };

export function renderOverview(ctx) {
  const { cur, prev, series, win, grain } = ctx.overview;
  if (!cur) return h("div.sfx-grid3", null, skeleton(250), skeleton(250), skeleton(250));
  const m = overviewModel({ cur, prev, blocks: series && series.pnl ? series.pnl : [], grain });
  const s = cur.sections;

  const cardFor = (c) => {
    const run = m.points.map((p) => (c.code === "revenue" ? p.revenue : c.code === "cogs" ? p.cogs : p.net));
    const runTarget = c.target === null ? [] : m.points.map((p) => (c.code === "revenue" ? p.revenueTarget : c.code === "cogs" ? p.cogsTarget : p.netTarget));
    // The target gets its own row: the figure in full text colour, the status beside it, and a bar filled to the
    // share reached (a loss fills nothing). The dashed line in the chart below is the same target, day by day.
    const reached = c.status.kind && c.status.pct !== null ? Math.max(0, Math.min(100, c.status.pct)) : null;
    const goal = tap("sfx-goal", `${c.title} target ${c.targetText}${c.status.kind ? ", " + c.status.pct.toFixed(0) + "% · " + c.status.text : ""}. Opens the details`,
      () => ctx.explain(targetDetail(c, cur)),
      h("div.sfx-goal-head", null,
        h("span.sfx-goal-label", null, "Target"),
        h(`span.sfx-goal-value${c.target === null ? ".sfx-muted" : ""}`, null, c.target === null ? (c.targetNote || "Not set") : c.targetText),
        c.status.kind ? h(`span.sfx-goal-status.sfx-${c.status.tone}`, null, `${c.status.pct.toFixed(0)}% · ${c.status.text}`) : null),
      reached !== null ? h("div.sfx-goal-bar", null, h(`div.sfx-goal-fill.sfx-${c.status.tone}`, { style: { width: `${reached}%` } })) : null);
    const legend = runTarget.length && runTarget.every((x) => x !== null && x !== undefined)
      ? h("div.sfx-legend", null, h(`span.sfx-key.sfx-key-${LINE[c.code]}`, null, "Actual to date"), h("span.sfx-key.sfx-key-target", null, "Target to date"))
      : null;
    return card(`sfx-metric${c.code === "net_profit" && m.loss ? ".sfx-loss" : ""}`,
      h("div.sfx-metric-title", null, c.title),
      tap("sfx-big", `${c.title} ${c.valueText}. Opens the exact figure`, () => ctx.explain(explain(s, "pnl", c.code)), c.valueText),
      h("div.sfx-metric-move", null,
        c.move ? pill(c.move, c.better, () => ctx.explain(compareDetail(c.title, cur, prev, win)), `Change against ${win.prev.label}. Opens the comparison`) : h("span.sfx-muted", null, prev ? "No comparison" : "Comparing…"),
        c.move ? h("span.sfx-muted", null, ` vs ${win.prev.label}`) : null),
      goal,
      run.length ? h("div.sfx-spark-wrap", { html: sparkSvg({ run, runTarget, w: 320, h: 70, color: LINE[c.code] }) })
        : (series === undefined ? skeleton(70) : h("div.sfx-muted.sfx-small", null, "The trend could not be loaded.")),
      run.length ? legend : null);
  };

  const netCard = () => {
    if (!m.points.length) return null;
    const sel = ctx.sel >= 0 && ctx.sel < m.points.length ? ctx.sel : m.points.length - 1;
    const p = m.points[sel];
    const bars = h("div.sfx-bars-wrap", { html: netBarsSvg({ values: m.points.map((x) => x.blockNet), labels: m.ticks, selected: sel, w: 1000, h: 170 }) });
    bars.addEventListener("click", (e) => {
      const i = e.target && e.target.getAttribute ? e.target.getAttribute("data-i") : null;
      if (i === null) return;
      const n = Number(i);
      if (n === sel) ctx.explain(blockDetail(m.points[n], grain)); else ctx.select(n);
    });
    return card("sfx-wide",
      h("div.sfx-net-head", null,
        h("div.sfx-metric-title", null, `Net per ${grain}`),
        tap("sfx-net-sel", `${m.names[sel]}. Opens its figures`, () => ctx.explain(blockDetail(p, grain)),
          h("span.sfx-muted", null, m.names[sel] + "  "), h(`strong.${p.blockNet < 0 ? "sfx-neg-text" : "sfx-pos-text"}`, null, tzsShort(p.blockNet)))),
      bars,
      h("div.sfx-muted.sfx-small", null, "Click a bar to pick it; click it again for its figures."));
  };

  return h("div", null,
    sectionTitle("Profit and loss", "TZS"),
    h("div.sfx-grid3", null, m.cards.map(cardFor)),
    netCard());
}
