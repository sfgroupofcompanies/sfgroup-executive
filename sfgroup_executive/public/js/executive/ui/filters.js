// The filter bar (6 Dec 2026): company, period, and the filters the selected company supports. Each control is a
// button that opens a dropdown anchored under it (never a dialog). The dropdowns live in <body>, outside the page's
// root, so the page can redraw while figures arrive without closing one that is in use. Escape or a click outside
// closes; the arrow keys move between options.
import { h } from "./dom.js";
import { monthGrid, pickDay, shiftMonth, PRESETS, presetOf, rangeError, MAX_DAYS } from "../calendar.js";
import { fromIso, toIso } from "../rules/dates.js";
import { dayCount, formatRange } from "../finance_model.js";

let open = null; // { el, anchorId, close }

const icon = (name, fallback) => (window.frappe && frappe.utils && frappe.utils.icon ? $(frappe.utils.icon(name, "sm"))[0] : document.createTextNode(fallback));
const chevron = () => h("span.sfx-chev", { "aria-hidden": "true" }, "▾");

export function closePopover() {
  if (!open) return;
  const o = open;
  open = null;
  o.el.remove();
  document.removeEventListener("mousedown", o.outside, true);
  document.removeEventListener("keydown", o.key, true);
  window.removeEventListener("resize", o.place);
  const a = document.querySelector(`[data-pop="${o.anchorId}"]`);
  if (a) { a.setAttribute("aria-expanded", "false"); if (o.refocus) a.focus(); }
}

/** Opens `content` under the anchor button (found again by data-pop after a redraw). */
function popover(anchorId, content, { width, align = "left" } = {}) {
  closePopover();
  const el = h("div.sfx-pop", { role: "dialog" }, content);
  if (width) el.style.width = width + "px";
  document.body.appendChild(el);
  const place = () => {
    const a = document.querySelector(`[data-pop="${anchorId}"]`);
    if (!a) return closePopover();
    const r = a.getBoundingClientRect(), w = el.offsetWidth;
    let left = align === "right" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, document.documentElement.clientWidth - w - 8));
    el.style.left = left + window.scrollX + "px";
    el.style.top = r.bottom + window.scrollY + 6 + "px";
  };
  const outside = (e) => {
    const a = document.querySelector(`[data-pop="${anchorId}"]`);
    if (!el.contains(e.target) && !(a && a.contains(e.target))) closePopover();
  };
  const key = (e) => {
    if (e.key === "Escape") { e.preventDefault(); open.refocus = true; closePopover(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const opts = [...el.querySelectorAll("[data-opt]")].filter((x) => !x.disabled);
      if (!opts.length) return;
      e.preventDefault();
      const i = opts.indexOf(document.activeElement), n = opts.length;
      const to = e.key === "ArrowDown" ? (i < 0 ? 0 : (i + 1) % n) : (i < 0 ? n - 1 : (i - 1 + n) % n);
      opts[to].focus();
    }
  };
  open = { el, anchorId, outside, key, place, close: closePopover };
  document.addEventListener("mousedown", outside, true);
  document.addEventListener("keydown", key, true);
  window.addEventListener("resize", place);
  const a = document.querySelector(`[data-pop="${anchorId}"]`);
  if (a) a.setAttribute("aria-expanded", "true");
  place();
  return el;
}

const isOpen = (id) => open && open.anchorId === id;
const toggle = (id, fn) => () => (isOpen(id) ? closePopover() : fn());

function fbtn(id, label, kids, onclick, extra = "") {
  return h(`button.sfx-fbtn${extra}`, { type: "button", "data-pop": id, "aria-haspopup": "true", "aria-expanded": String(isOpen(id)), "aria-label": label, onclick }, kids);
}

// ---- company ----------------------------------------------------------------------------------------------------
/** subs: [{code, name, has_token}]; companies with reports first, the rest marked "No data yet". */
export function companyControl(subs, current, onPick) {
  const cur = subs.find((x) => x.code === current);
  const connected = subs.filter((x) => x.has_token).length;
  const show = () => {
    const search = h("input.form-control.input-sm.sfx-pop-search", { type: "search", placeholder: "Search companies", "aria-label": "Search companies" });
    const list = h("div.sfx-pop-list", { role: "listbox", "aria-label": "Companies" });
    const row = (x) => h(`button.sfx-opt${x.code === current ? ".sfx-on" : ""}${x.has_token ? "" : ".sfx-dim"}`,
      { type: "button", role: "option", "data-opt": "", "aria-selected": String(x.code === current), onclick: () => { closePopover(); if (x.code !== current) onPick(x.code); } },
      h("span.sfx-opt-text", null, h("span", null, x.name), x.has_token ? null : h("span.sfx-opt-sub", null, "No data yet")),
      x.code === current ? h("span.sfx-check", { "aria-hidden": "true" }, "✓") : null);
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      const hit = subs.filter((x) => !q || x.name.toLowerCase().includes(q) || x.code.toLowerCase().includes(q));
      const groups = [["With reports", hit.filter((x) => x.has_token)], ["Awaiting reports", hit.filter((x) => !x.has_token)]];
      list.innerHTML = "";
      for (const [title, xs] of groups) if (xs.length) list.append(h("div.sfx-pop-group", null, title), ...xs.map(row));
      if (!hit.length) list.append(h("div.sfx-muted.sfx-pop-empty", null, "No company matches"));
    };
    search.addEventListener("input", fill);
    fill();
    popover("company", [search, list], { width: 340 });
    search.focus();
  };
  return fbtn("company", `Company: ${cur ? cur.name : "none"}. ${connected} of ${subs.length} with reports. Opens the company list`,
    [icon("organization", ""), h("span.sfx-fbtn-text.sfx-strong", null, cur ? cur.name : "Choose a company"), chevron()], toggle("company", show), ".sfx-company-btn");
}

// ---- period ------------------------------------------------------------------------------------------------------
/** period = {kind, back, from, to}; win = its window (dates text); onApply(newPeriod); step(dir) -> newPeriod | null. */
export function periodControl(period, win, onApply, step, today = new Date()) {
  const prev = step(-1), next = step(1);
  const show = () => {
    let sel = period.kind === "custom" ? { from: period.from, to: period.to } : { from: win.from, to: win.to };
    let hover = null;
    const end = fromIso(sel.to || toIso(today));
    let [y, m] = shiftMonth(end.getFullYear(), end.getMonth(), -1);
    const t = toIso(today);
    const presets = h("div.sfx-presets", { role: "listbox", "aria-label": "Quick picks" }, PRESETS.map((p) =>
      h(`button.sfx-opt${presetOf(period) === p.id ? ".sfx-on" : ""}`, { type: "button", role: "option", "data-opt": "", "aria-selected": String(presetOf(period) === p.id),
        onclick: () => { closePopover(); onApply({ kind: p.kind, back: p.back, from: "", to: "" }); } }, p.label,
        presetOf(period) === p.id ? h("span.sfx-check", { "aria-hidden": "true" }, "✓") : null)),
      h(`div.sfx-opt.sfx-opt-static${period.kind === "custom" ? ".sfx-on" : ""}`, null, "Custom range"));
    const cal = h("div.sfx-cal-wrap");
    const foot = h("div.sfx-cal-foot");
    const inRange = (d) => { const b = sel.to || hover; if (!sel.from || !b) return false; const [a, z] = sel.from <= b ? [sel.from, b] : [b, sel.from]; return d >= a && d <= z; };
    const month = (yy, mm) => {
      const name = new Date(yy, mm, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
      return h("div.sfx-cal", null, h("div.sfx-cal-name", null, name),
        h("div.sfx-cal-grid", { role: "grid", "aria-label": name },
          ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => h("div.sfx-cal-dow", { "aria-hidden": "true" }, d)),
          monthGrid(yy, mm).flat().map((d) => d === null ? h("div") : h(`button.sfx-day${inRange(d) ? ".sfx-in" : ""}${d === sel.from || d === sel.to ? ".sfx-edge" : ""}${d === t ? ".sfx-today" : ""}`, {
            type: "button", disabled: d > t, "aria-label": fromIso(d).toDateString(), "aria-pressed": String(d === sel.from || d === sel.to),
            onclick: () => { sel = pickDay(sel, d); hover = null; draw(); },
            onmouseenter: () => { if (sel.from && !sel.to) { hover = d; draw(); } },
          }, String(fromIso(d).getDate())))));
    };
    const draw = () => {
      const [y2, m2] = shiftMonth(y, m, 1);
      const canNext = toIso(new Date(y2, m2 + 1, 1)) <= t;
      cal.innerHTML = "";
      cal.append(
        h("div.sfx-cal-nav", null,
          h("button.sfx-icon-btn", { type: "button", "aria-label": "Earlier months", onclick: () => { [y, m] = shiftMonth(y, m, -1); draw(); } }, "‹"),
          h("button.sfx-icon-btn", { type: "button", "aria-label": "Later months", disabled: !canNext, onclick: () => { [y, m] = shiftMonth(y, m, 1); draw(); } }, "›")),
        h("div.sfx-cal-months", null, month(y, m), month(y2, m2)));
      const err = rangeError(sel.from, sel.to, today);
      const summary = sel.from && sel.to ? `${formatRange(sel.from, sel.to)} · ${dayCount(sel.from, sel.to)} day${dayCount(sel.from, sel.to) === 1 ? "" : "s"}`
        : sel.from ? `From ${formatRange(sel.from, sel.from)} — choose the end date` : "Choose the first day";
      foot.innerHTML = "";
      foot.append(
        h("div", null, h("div.sfx-strong", null, summary), err && sel.to ? h("div.sfx-bad-text.sfx-small", null, err) : h("div.sfx-muted.sfx-small", null, `Up to ${MAX_DAYS} days`)),
        h("div.sfx-cal-actions", null,
          h("button.btn.btn-default.btn-sm", { type: "button", onclick: () => { open.refocus = true; closePopover(); } }, "Cancel"),
          h("button.btn.btn-primary.btn-sm", { type: "button", disabled: !!err, onclick: () => { closePopover(); onApply({ kind: "custom", back: 0, from: sel.from, to: sel.to }); } }, "Apply")));
    };
    draw();
    popover("period", h("div.sfx-period-pop", null, presets, h("div.sfx-cal-side", null, cal, foot)), { width: 720 });
    const first = document.querySelector(".sfx-pop .sfx-presets .sfx-on") || document.querySelector(".sfx-pop .sfx-presets [data-opt]");
    if (first) first.focus();
  };
  return h("div.sfx-period-ctl", { role: "group", "aria-label": "Period" },
    h("button.sfx-fbtn.sfx-step", { type: "button", "aria-label": "Earlier period", disabled: !prev, onclick: () => prev && onApply(prev) }, "‹"),
    fbtn("period", `Period ${win.dates}. Opens the date picker`, [icon("calendar", ""), h("span.sfx-fbtn-text.sfx-strong", null, win.dates), chevron()], toggle("period", show), ".sfx-period-btn"),
    h("button.sfx-fbtn.sfx-step", { type: "button", "aria-label": "Later period", disabled: !next, onclick: () => next && onApply(next) }, "›"));
}

// ---- small option menus (cargo, load) ------------------------------------------------------------------------------
/** options: [[value, label]]; the first is "all". Picking applies at once. */
export function menuControl(id, name, options, value, onPick) {
  const cur = options.find(([v]) => v === value) || options[0];
  const show = () => popover(id, h("div.sfx-pop-list", { role: "listbox", "aria-label": name }, options.map(([v, label]) =>
    h(`button.sfx-opt${v === value ? ".sfx-on" : ""}`, { type: "button", role: "option", "data-opt": "", "aria-selected": String(v === value),
      onclick: () => { closePopover(); if (v !== value) onPick(v); } }, label, v === value ? h("span.sfx-check", { "aria-hidden": "true" }, "✓") : null))), { width: 200 });
  const active = value && value !== options[0][0];
  return fbtn(id, `${name}: ${cur[1]}. Opens the ${name.toLowerCase()} list`,
    [h("span.sfx-muted", null, `${name}:`), h("span.sfx-fbtn-text.sfx-strong", null, cur[1]), chevron()],
    () => { if (isOpen(id)) closePopover(); else { show(); const f = document.querySelector(".sfx-pop .sfx-on"); if (f) f.focus(); } }, active ? ".sfx-fbtn-active" : "");
}
