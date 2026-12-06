// Shared page pieces: cards, section titles, change pills, notices, skeletons, the explain dialog.
import { h, tap, esc } from "./dom.js";

export const card = (cls, ...kids) => h(`div.sfx-card${cls ? "." + cls : ""}`, null, ...kids);

export function sectionTitle(title, unit) {
  return h("div.sfx-section-title", null, h("h3", null, title), unit ? h("span.sfx-unit", null, unit) : null);
}

/** Green when better, red when worse, grey when neither (phone TrendPill). */
export function pill(text, better, onclick, label) {
  const cls = better === true ? "good" : better === false ? "bad" : "neutral";
  const el = h(`span.sfx-pill.sfx-${cls}`, null, text);
  return onclick ? tap("sfx-pill-tap", label || text, onclick, el) : el;
}

export function notice(title, text, action, onAction, tone) {
  return h(`div.sfx-notice${tone ? ".sfx-" + tone : ""}`, null,
    h("div.sfx-notice-title", null, title), h("div.sfx-notice-text", null, text),
    action ? h("button.btn.btn-default.btn-sm", { type: "button", onclick: onAction }, action) : null);
}

export function skeleton(height, extra) {
  return h(`div.sfx-skel${extra ? "." + extra : ""}`, { style: { height: `${height}px` }, "aria-hidden": "true" });
}

/** The phone's DetailSheet as a desk dialog: title, figure, one sentence, rows, meaning, source. */
export function openExplain(detail) {
  if (!detail || typeof frappe === "undefined") return;
  const rows = (detail.rows || []).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="sfx-num">${esc(v)}</td></tr>`).join("");
  const d = new frappe.ui.Dialog({
    title: detail.title || "",
    size: "large",
    fields: [{
      fieldtype: "HTML", fieldname: "body",
      options: `<div class="sfx-explain">
        ${detail.value ? `<div class="sfx-explain-value">${esc(detail.value)}</div>` : ""}
        ${detail.insight ? `<p class="sfx-explain-insight">${esc(detail.insight)}</p>` : ""}
        ${rows ? `<table class="sfx-explain-rows">${rows}</table>` : ""}
        ${detail.meaning ? `<p class="sfx-explain-meaning">${esc(detail.meaning)}</p>` : ""}
        ${detail.source ? `<p class="sfx-explain-source">${esc(detail.source)}</p>` : ""}
      </div>`,
    }],
  });
  d.show();
}
