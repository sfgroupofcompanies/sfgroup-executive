// SVG charts as strings, drawn the phone's way (ui/fig.tsx Dial, ui/pulse.tsx TargetCard spark and NetPerBlock,
// ui/finance.tsx Waterfall). Pure functions: given the figures they return markup; colours come from CSS classes so
// ERPNext's light and dark themes both work. Labels go through esc(); figures are formatted by the caller.
import { esc } from "./dom.js";

const f1 = (x) => (Math.round(x * 10) / 10).toString();

/** Half-circle dial: the right end is 100%. Over 100% a deeper second pass starts again from the left (min 3%). */
export function dialSvg({ pct, color, text }) {
  const W = 180, H = 104, cx = 90, cy = 94, r = 76, sw = 12;
  const pt = (frac) => {  // 0 = left end, 1 = right end of the half circle
    const a = Math.PI * (1 - frac);
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  };
  const arc = (from, to) => {
    const [x1, y1] = pt(from), [x2, y2] = pt(to);
    return `M${f1(x1)} ${f1(y1)} A${r} ${r} 0 0 1 ${f1(x2)} ${f1(y2)}`;
  };
  const parts = [`<path class="sfx-track" d="${arc(0, 1)}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`];
  let label = "-";
  if (pct !== null && pct !== undefined && Number.isFinite(pct)) {
    const first = Math.max(0, Math.min(1, pct / 100));
    if (first > 0) parts.push(`<path class="sfx-arc sfx-${esc(color)}" d="${arc(0, first)}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`);
    if (pct > 100) {
      const over = Math.max(0.03, Math.min(1, (pct - 100) / 100));
      parts.push(`<path class="sfx-arc sfx-over sfx-${esc(color)}" d="${arc(0, over)}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`);
    }
    label = text ?? `${pct.toFixed(0)}%`;  // text: a rate that must keep its decimals (99.95% is not 100%)
  }
  for (const t of [0.25, 0.5, 0.75]) {
    const a = Math.PI * (1 - t), x1 = cx + (r - sw) * Math.cos(a), y1 = cy - (r - sw) * Math.sin(a);
    const x2 = cx + (r - sw - 5) * Math.cos(a), y2 = cy - (r - sw - 5) * Math.sin(a);
    parts.push(`<line class="sfx-tick" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}"/>`);
  }
  parts.push(`<text class="sfx-dial-pct" x="${cx}" y="${cy - 8}" text-anchor="middle">${esc(label)}</text>`);
  return `<svg class="sfx-dial" viewBox="0 0 ${W} ${H}" role="img" aria-hidden="true">${parts.join("")}</svg>`;
}

/** Running total line with a soft fill to zero, and the running target as a dashed line when there is one. */
export function sparkSvg({ run, runTarget, w, h, color }) {
  const n = run.length;
  if (!n) return "";
  const tg = runTarget && runTarget.length === n && runTarget.every((x) => x !== null && x !== undefined) ? runTarget : [];
  const all = [...run, ...tg, 0], max = Math.max(...all), min = Math.min(...all), span = max - min || 1;
  const top = 6, bot = h - 6;
  const X = (i) => (n <= 1 ? w / 2 : 4 + (i * (w - 8)) / (n - 1));
  const Y = (v) => top + ((max - v) / span) * (bot - top);
  const line = run.map((v, i) => `${i ? "L" : "M"}${f1(X(i))} ${f1(Y(v))}`).join(" ");
  const zy = f1(Y(0));
  const parts = [];
  if (n > 1) parts.push(`<path class="sfx-fill sfx-${esc(color)}" d="${line} L${f1(X(n - 1))} ${zy} L${f1(X(0))} ${zy} Z"/>`);
  if (min < 0) parts.push(`<line class="sfx-zero" x1="0" x2="${w}" y1="${zy}" y2="${zy}"/>`);
  parts.push(`<path class="sfx-line sfx-${esc(color)}" d="${line}" fill="none"/>`);
  if (tg.length > 1) parts.push(`<path class="sfx-target" d="${tg.map((v, i) => `${i ? "L" : "M"}${f1(X(i))} ${f1(Y(v))}`).join(" ")}" fill="none" stroke-dasharray="4 4"/>`);
  parts.push(`<circle class="sfx-dot sfx-${esc(color)}" cx="${f1(X(n - 1))}" cy="${f1(Y(run[n - 1]))}" r="3.5"/>`);
  return `<svg class="sfx-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-hidden="true">${parts.join("")}</svg>`;
}

/** Net per block: bars above zero for a profit, below for a loss. Each bar carries data-i for clicks. */
export function netBarsSvg({ values, labels, selected, w, h }) {
  const n = values.length;
  if (!n) return "";
  const LAB = 18, top = 6, bot = h - LAB;
  const max = Math.max(0, ...values), min = Math.min(0, ...values), span = max - min || 1;
  const Y = (v) => top + ((max - v) / span) * (bot - top);
  const slot = w / n, bw = Math.max(2, Math.min(28, slot * 0.62));
  const zy = Y(0);
  const every = n <= 16 ? 1 : n <= 32 ? 3 : Math.ceil(n / 10);
  const parts = [`<line class="sfx-zero" x1="0" x2="${w}" y1="${f1(zy)}" y2="${f1(zy)}"/>`];
  values.forEach((v, i) => {
    const x = i * slot + (slot - bw) / 2, y = Math.min(Y(v), zy), bh = Math.max(1, Math.abs(Y(v) - zy));
    const cls = `sfx-bar ${v < 0 ? "sfx-neg" : "sfx-pos"}${i === selected ? " sfx-sel" : ""}`;
    parts.push(`<rect class="${cls}" data-i="${i}" x="${f1(x)}" y="${f1(y)}" width="${f1(bw)}" height="${f1(bh)}" rx="2"><title>${esc(labels[i])}</title></rect>`);
    if (i % every === 0 || i === n - 1 || i === selected) {
      parts.push(`<text class="sfx-axis" x="${f1(i * slot + slot / 2)}" y="${h - 4}" text-anchor="middle">${esc(labels[i])}</text>`);
    }
  });
  return `<svg class="sfx-bars" viewBox="0 0 ${w} ${h}" role="img" aria-hidden="true">${parts.join("")}</svg>`;
}

/** Revenue → COGS → gross → other expenses → net, with round axis ticks on the right. Columns carry data-code. */
export function waterfallSvg(model, { w, h, short }) {
  const AXIS = 52, TOP = 8, BOT = 22, plotW = w - AXIS;
  const { hi, lo } = model, span = hi - lo || 1;
  const Y = (v) => TOP + ((hi - v) / span) * (h - TOP - BOT);
  const slot = plotW / model.cols.length, bw = Math.min(64, slot * 0.6);
  const parts = [];
  for (const t of model.ticks) {
    parts.push(`<line class="${t === 0 ? "sfx-zero" : "sfx-grid"}" x1="0" x2="${plotW}" y1="${f1(Y(t))}" y2="${f1(Y(t))}"/>`);
    parts.push(`<text class="sfx-axis" x="${w - 4}" y="${f1(Y(t) + 4)}" text-anchor="end">${esc(short(t))}</text>`);
  }
  model.cols.forEach((c, i) => {
    const y1 = Y(Math.max(c.from, c.to)), y2 = Y(Math.min(c.from, c.to));
    const x = i * slot + (slot - bw) / 2;
    parts.push(`<g class="sfx-col" data-code="${esc(c.code)}" tabindex="0" role="button" aria-label="${esc(c.label)}">` +
      `<rect class="sfx-wf sfx-${esc(c.kind)}" x="${f1(x)}" y="${f1(y1)}" width="${f1(bw)}" height="${f1(Math.max(1, y2 - y1))}" rx="3"/>` +
      `<text class="sfx-axis" x="${f1(i * slot + slot / 2)}" y="${h - 6}" text-anchor="middle">${esc(c.label)}</text></g>`);
  });
  return `<svg class="sfx-waterfall" viewBox="0 0 ${w} ${h}" role="img" aria-hidden="true">${parts.join("")}</svg>`;
}
