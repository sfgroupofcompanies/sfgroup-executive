// What the Finance tab shows (the phone's FinanceScreen + PnlStatement, same rules): a waterfall from revenue to net
// and a statement with one change column against pnl_previous. Figures come from the gateway untouched.
import { pick, short } from "./rules/kpi.js";
import { fromIso } from "./rules/dates.js";

/** "Nov 1 – 9, 2026" or "Sep 1 – Oct 31, 2026" (phone ui/sheets.tsx formatRange). */
export function formatRange(from, to) {
  const a = fromIso(from), b = fromIso(to);
  const m = (d) => d.toLocaleDateString("en-US", { month: "short" });
  const left = `${m(a)} ${a.getDate()}`;
  const right = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() ? `${b.getDate()}` : `${m(b)} ${b.getDate()}`;
  return `${left} – ${right}, ${b.getFullYear()}`;
}

export const dayCount = (from, to) => Math.round((fromIso(to).getTime() - fromIso(from).getTime()) / 86400000) + 1;

function val(payload, code) {
  const c = pick(payload && payload.sections, "pnl", code);
  return c && !c.error && typeof c.value === "number" ? c.value : null;
}

/** Phone ui/finance.tsx Change: % against a same-sign base, otherwise the amount; costs read the other way. */
export function change(now, then, cost) {
  if (now === null || then === null || then === undefined) return null;
  const diff = now - then;
  const better = cost ? diff <= 0 : diff >= 0;
  const flipped = then === 0 || Math.sign(now) !== Math.sign(then);
  const pct = Math.abs((diff / Math.abs(then)) * 100);
  const text = flipped ? short(Math.abs(diff)) : `${pct >= 100 ? pct.toFixed(0) : pct.toFixed(1)}%`;
  return { text: `${diff >= 0 ? "▲" : "▼"} ${text}`, better };
}

function niceStep(hi0, lo0) {
  const raw = (hi0 - lo0) / 4, mag = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.95) ?? 10 * mag;
}

function waterfall(rv, cogs, gp, ex, np) {
  rv = rv ?? 0; gp = gp ?? 0; np = np ?? 0;
  const hi0 = Math.max(rv, gp, 1), lo0 = Math.min(0, np, gp);
  const step = niceStep(hi0, lo0);
  const hi = Math.ceil(hi0 / step) * step, lo = Math.floor(lo0 / step) * step;
  const ticks = [];
  for (let t = lo; t <= hi + 1e-6; t += step) ticks.push(Math.round(t * 100) / 100);
  return {
    hi, lo, step, ticks,
    cols: [
      { code: "revenue", label: "Revenue", from: 0, to: rv, kind: "total" },
      { code: "cogs", label: "COGS", from: gp, to: rv, kind: "cost" },
      { code: "gross_profit", label: "Gross", from: 0, to: gp, kind: "subtotal" },
      { code: "expenses", label: "Expenses", from: np, to: gp, kind: "cost" },
      { code: "net_profit", label: np < 0 ? "Net loss" : "Net profit", from: 0, to: np, kind: np < 0 ? "loss" : "gain" },
    ],
  };
}

export function financeModel(payload) {
  const p = payload && payload.pnl_previous ? payload.pnl_previous : null;
  const v = (code) => val(payload, code);
  const margin = (code, word) => {
    const c = pick(payload && payload.sections, "pnl", code);
    return c && typeof c.margin_pct === "number" ? `${c.margin_pct.toFixed(1)}% ${word}` : null;
  };
  const net = v("net_profit");
  const loss = (net ?? 0) < 0;
  const row = (code, name, prevKey, opts = {}) => {
    const value = v(code);
    const digits = value === null ? "-" : short(opts.cost ? Math.abs(value) : value);
    return {
      code, name, value, cost: !!opts.cost, total: !!opts.total, sub: opts.sub || null,
      shown: opts.cost && value !== null ? `(${digits})` : digits,
      change: p ? change(value, p[prevKey], opts.cost) : null,
      tone: code === "net_profit" && loss ? "loss" : null,
    };
  };
  return {
    loss,
    prev: p,
    prevLabel: p ? formatRange(p.from, p.to) : "",
    rows: [
      row("revenue", "Revenue", "revenue"),
      row("cogs", "Cost of goods sold", "cogs", { cost: true }),
      row("gross_profit", "Gross profit", "gross_profit", { total: true, sub: margin("gross_profit", "gross margin") }),
      row("expenses", "Other expenses", "expenses", { cost: true }),
      row("net_profit", loss ? "Net loss" : "Net profit", "net_profit", { total: true, sub: margin("net_profit", "net margin") }),
    ],
    waterfall: waterfall(v("revenue"), v("cogs"), v("gross_profit"), v("expenses"), net),
    breakdown: payload && payload.pnl_breakdown ? payload.pnl_breakdown : null,
  };
}
