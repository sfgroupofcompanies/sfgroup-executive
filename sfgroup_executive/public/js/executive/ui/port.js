// Port (TANeSW) card on the Operations tab: containers at the port, days at port, on the road, free days ending, over
// free days. Same figures and wording as the phone (ui/port.tsx); on the web it is its own card (6 Dec 2026), the
// phone keeps it inside Inventory movement. Figures are the TANeSW site's, untouched.
import { h, tap } from "./dom.js";
import { allocatedTotal, coverageNote, portMoment, portWhen } from "../rules/port.js";
import { toIso } from "../rules/dates.js";
import { int } from "../rules/money.js";
import { PORT_LISTS, listDiffers, portListModel } from "../port_list_model.js";

const SOURCE = "TANeSW integration site: each container's TANeSW times (discharged, gate out, carry-in at our ICD, diverted)";
const PROBLEMS = {
  port_not_configured: "The TANeSW site is not connected for this company yet.",
  upstream_timeout: "The TANeSW site took too long to answer; refresh to try again.",
};

// 6 Dec 2026, as on the phone: At the port, On the road, Free days ending and Over free days open the containers behind
// the count (openList); Days at port is an average, so it keeps its explanation.
export function portBlock(data, loading, explain, openList) {
  if (loading && !(data && data.picture)) return h("div.sfx-skel", { style: { height: "150px" } });
  if (!data || !data.picture) {
    const code = data && data.errors && data.errors[0] ? data.errors[0].code : "";
    return h("div.sfx-card", null, h("div.sfx-muted", null, PROBLEMS[code] || "Port figures could not be loaded; refresh to try again."));
  }
  const p = data.picture;
  const live = portWhen(data.as_of, toIso(new Date()));  // "now" = the lists are read live
  const when = portMoment(data.as_of, toIso(new Date()));
  const note = coverageNote(data.period.from, data.earliest_arrival);
  const avg = (v) => (v === undefined || v === null ? "-" : Number(v).toFixed(1));
  const stat = (label, value, sub, detail, list) => tap("sfx-stat", `${label} ${value}, ${sub}${list ? ", lists the containers" : ""}`,
    () => (list && openList ? openList(list, live) : explain(detail)),
    h("div.sfx-muted", null, label), h("div.sfx-stat-value", null, value), h("div.sfx-muted.sfx-small", null, sub));
  const over = (p.over_free_local || 0) + (p.over_free_transit || 0);
  return h("div.sfx-card.sfx-port", null,
    h("div.sfx-port-head", null, h("span.sfx-metric-title", null, live === "now" ? `Containers at the port, as of ${when}` : `Containers at the port, ${when}`), h("span.sfx-muted.sfx-small", null, "From the TANeSW integration site")),
    h("div.sfx-stats.sfx-stats5", null,
      stat("At the port", int(p.at_port), `Local ${int(p.at_port_local)} · Transit ${int(p.at_port_transit)}`, {
        title: `At the port, ${when}`, value: `${int(p.at_port)} containers`, insight: null,
        rows: [["Local", int(p.at_port_local)], ["Transit", int(p.at_port_transit)]].concat(p.at_port_unknown ? [["Local / Transit unknown", int(p.at_port_unknown)]] : []),
        meaning: PORT_LISTS.at_port.meaning, source: SOURCE }, "at_port"),
      stat("Days at port", `${avg(p.avg_dwell_local)} · ${avg(p.avg_dwell_transit)}`, "average, Local · Transit", {
        title: `Average days at the port, ${when}`, value: `${avg(p.avg_dwell_local)} · ${avg(p.avg_dwell_transit)} days`, insight: null,
        rows: [["Local", `${avg(p.avg_dwell_local)} days`], ["Transit", `${avg(p.avg_dwell_transit)} days`]],
        meaning: "How long the containers still at the port have been there since discharge, on average.", source: SOURCE }),
      stat("On the road", int(p.on_road), live === "now" ? `at ${when}` : when, {
        title: `On the road, ${when}`, value: `${int(p.on_road)} containers`, insight: null, rows: [],
        meaning: PORT_LISTS.on_road.meaning, source: SOURCE }, "on_road"),
      stat("Free days ending", int(p.free_ending), "in 2 days or less", {
        title: `Free days ending, ${when}`, value: `${int(p.free_ending)} containers`, insight: null, rows: [],
        meaning: PORT_LISTS.free_ending.meaning, source: SOURCE }, "free_ending"),
      stat("Over free days", int(over), `Local ${int(p.over_free_local)} · Transit ${int(p.over_free_transit)}`, {
        title: `Over free days, ${when}`, value: `${int(over)} containers`, insight: null,
        rows: [["Local (5 free days)", int(p.over_free_local)], ["Transit (15 free days)", int(p.over_free_transit)]],
        meaning: PORT_LISTS.over_free.meaning, source: SOURCE }, "over_free")),
    note ? h("div.sfx-warn-text.sfx-small", null, note) : null);
}

/** The Allocated dial's explanation when it shows TANeSW's figure, with ERPNext's own count beside it (phone taneswAllocDetail). */
export function taneswAllocDetail(data, erp, target) {
  const a = allocatedTotal(data.allocation);
  return {
    title: "Allocated (TANeSW)", value: `${int(a.total)} containers`, insight: null,
    rows: [["Target for the period", int(target)], ["Vessels arriving in the period", String(a.vessels)]]
      .concat(a.blank ? [["Vessels without a figure yet", String(a.blank)]] : [])
      .concat([["ERPNext Allocation View", int(erp)]])
      .concat(a.storedAt ? [["Stored at", a.storedAt.slice(0, 16)]] : []),
    meaning: "Containers TANeSW allocated to our ICD on vessels arriving in the period, as stored every hour, against the allocation target set in ERPNext. ERPNext's own count is shown for comparison; a gap usually means a manifest not yet entered in ERPNext or a diversion.",
    source: "TANeSW integration site: TANeSW Container Allocation, stored hourly. Target: KPI Target in ERPNext",
  };
}

/** The containers behind one port figure, read when opened, for the same period and moment as the figures (phone
 *  PortListSheet). `read` returns a promise of the gateway answer, or null when the call failed. */
// `outdated`: called when the live list shows another count than the card, so the card is read again (21 Dec 2026).
export function openPortList(read, data, list, when, outdated) {
  if (typeof frappe === "undefined") return;
  const d = new frappe.ui.Dialog({ title: portListModel(null, list, when, true).title, size: "large",
    fields: [{ fieldtype: "HTML", fieldname: "body" }] });
  const box = h("div.sfx-explain.sfx-plist");
  const paint = (m) => {
    // One wrapper: h() flattens the nested lists of rows; replaceChildren would turn an array into text.
    box.replaceChildren(h("div", null,
      h("p.sfx-explain-meaning", null, m.meaning),
      m.state === "loading" ? [1, 2, 3].map(() => h("div.sfx-skel.sfx-plist-skel", { "aria-hidden": "true" }))
        : m.state !== "rows" ? h("p.sfx-plist-note", null, m.text)
        : [h("div.sfx-muted.sfx-small.sfx-plist-count", null, m.count),
          h("ul.sfx-plist-rows", null, m.rows.map((r) => h("li.sfx-plist-row", null,
            h("div.sfx-plist-box", null, h("div.sfx-plist-title", null, r.title), r.sub ? h("div.sfx-muted.sfx-small", null, r.sub) : null),
            h(`div.sfx-plist-value${r.tone === "bad" ? ".sfx-neg-text" : r.tone === "warning" ? ".sfx-warn-text" : ""}`, null, r.value))))],
      h("p.sfx-explain-source", null, `Source: ${SOURCE}`)));
  };
  paint(portListModel(null, list, when, true));
  d.fields_dict.body.$wrapper.empty().append(box);
  d.show();
  const asOf = when === "now" || !data.as_of ? "" : String(data.as_of).slice(0, 10);
  read({ category: list, from_date: data.period.from, to_date: data.period.to, as_of: asOf })
    .then((r) => {
      paint(portListModel(r, list, when, false));
      if (outdated && listDiffers(r, data.picture, list)) outdated();
    }, () => paint(portListModel(null, list, when, false)));
}
