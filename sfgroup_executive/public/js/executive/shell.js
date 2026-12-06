// The Executive dashboard page: the filter bar (company, period, the company's own filters), live status, refresh,
// tabs, and the reads behind them. On the web one period applies to all three tabs (6 Dec 2026): a desk filter stays
// put when you switch tabs. Cargo / load appear only for a company whose reports have them (gateway `features`).
import { h, tap } from "./ui/dom.js";
import { notice, openExplain } from "./ui/parts.js";
import { createGate } from "./gate.js";
import { createLoader, kpiArgs, seriesArgs, portArgs } from "./loader.js";
import { savedPlan, pickSaved, KPI_PARTS } from "./saved.js";
import { visibleTabs } from "./access.js";
import { periodWindow, trendGrainFor } from "./rules/overview.js";
import { companyControl, periodControl, menuControl, closePopover } from "./ui/filters.js";
import { stepPeriod } from "./calendar.js";
import { portGrain } from "./rules/port.js";
import { openPortList } from "./ui/port.js";
import { pnlComparePeriod } from "./rules/compare.js";
import { mergeParts } from "./rules/parts.js";
import { clockFromIso } from "./rules/kpi.js";
import { dayCount } from "./finance_model.js";
import { comparePartsToRead, COMPARE_MAX_DAYS } from "./operations_model.js";
import { renderOverview } from "./tabs/overview.js";
import { renderFinance } from "./tabs/finance.js";
import { renderOperations } from "./tabs/operations.js";

const API = "sfgroup_executive.api.";
const TAB_NAMES = { overview: "Overview", finance: "Finance", operations: "Operations" };
const CARGO = [["", "All"], ["Local", "Local"], ["Transit", "Transit"]];
const LOAD = [["", "All"], ["FCL", "FCL"], ["LCL", "LCL"]];

export { frappeCall } from "./frappe_call.js";
import { createBackgroundCall } from "./background_call.js";

const store = {
  get(k, d) { try { const v = localStorage.getItem(`sfexec:${frappe.session.user}:${k}`); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(`sfexec:${frappe.session.user}:${k}`, JSON.stringify(v)); } catch (e) { /* private mode */ } },
};

// Reads go to the gateway through background jobs (background_call.js, 22 Dec 2026), never holding a web worker.
export function mount(wrapper, page, send = createBackgroundCall()) {
  const root = h("div.sfx-root");
  $(wrapper).find(".layout-main-section").empty().append(root);

  const st = {
    me: null, subs: [], company: store.get("company", null), tab: store.get("tab", "overview"),
    p: { kind: "month", back: 0, from: "", to: "" }, cargo: "", freight: "", currency: store.get("currency", "USD") === "TZS" ? "TZS" : "USD",
    port: { on: false, loading: false, data: null, prev: null },
    sel: -1, ovPrev: null, ovSeries: undefined, opPrev: {}, opPrevPeriod: null, opAsked: [], comparing: { billing: false, inventory: false },
    fatal: null,
  };
  // Every read goes through the gate: at most 2 at once, the tab on screen first (gate.js).
  const gate = createGate(send, { front: () => (st.tab === "overview" ? "ov" : "fo") });
  const call = gate("page");
  const ovL = createLoader(gate("ov"));
  const foL = createLoader(gate("fo"));
  let raf = 0;
  const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  ovL.onPart(() => { redraw(); });
  foL.onPart(() => { redraw(); startOpsCompare(); });

  const sections = () => (st.me && st.me.sections) || [];
  const can = (s) => sections().includes("*") || sections().includes(s);
  const tabs = () => visibleTabs(sections());
  const picked = () => st.subs.find((x) => x.code === st.company);
  const awaiting = () => !!picked() && !picked().has_token;
  const features = () => (picked() && picked().features) || [];
  const hasCargo = () => features().includes("cargo_filters");
  const hasPort = () => features().includes("port") && can("inventory");
  const win = () => periodWindow(st.p.kind, st.p.back, st.p.from, st.p.to);
  const ovWin = win, foWin = win;
  const foView = () => { const w = win(); return { subsidiary: st.company, from: w.from, to: w.to, cargo_type: hasCargo() ? st.cargo : "", freight: hasCargo() ? st.freight : "", currency: st.currency }; };

  // ---- reads ---------------------------------------------------------------------------------------------------
  function loadOverview(force) {
    if (!can("pnl") || awaiting()) return;
    const w = ovWin(), grain = trendGrainFor(st.p.kind, w.from, w.to);
    st.ovPrev = null; st.ovSeries = undefined; st.sel = -1;
    ovL.load({ subsidiary: st.company, from: w.from, to: w.to }, ["pnl"], { force });
    ovL.extra(API + "get_kpis", kpiArgs({ subsidiary: st.company, from: w.prev.from, to: w.prev.to }, "pnl"))
      .then((r) => { if (r) { st.ovPrev = r; redraw(); } });
    ovL.extra(API + "get_series", seriesArgs({ subsidiary: st.company, from: w.from, to: w.to }, grain))
      .then((r) => { st.ovSeries = r && r.pnl ? r : (st.ovSeries || null); redraw(); });  // a failed read keeps a saved trend
  }

  function loadFinOps(force) {
    if (awaiting()) return;
    const parts = [];
    if (can("pnl")) parts.push("pnl");
    if (can("billing")) parts.push("billing");
    if (can("inventory")) parts.push("ops", "alloc");
    st.opPrev = {}; st.opPrevPeriod = null; st.opAsked = []; st.comparing = { billing: false, inventory: false };
    // Port state BEFORE foL.load: load hands back answers kept for this view at once, which starts the comparison
    // reads, and the earlier-period TANeSW read must land on this view's port state, not the previous one.
    st.port = { on: hasPort(), loading: hasPort(), data: null, prev: null };
    const pt = st.port;
    if (parts.length) foL.load(foView(), parts, { force });
    // Port (TANeSW): its own read from the company's TANeSW site, beside the ERPNext parts.
    if (pt.on) {
      const v = foView();
      foL.extra(API + "get_port", portArgs(v, portGrain(v.from, v.to), { force }))
        .then((r) => { if (st.port !== pt) return; pt.data = r || pt.data; pt.loading = false; redraw(); });  // a newer view replaced pt; a failed read keeps a saved copy
    }
  }

  // A list, read live, showed another count than the card: read the card again, quietly, for the same view.
  function reloadPort(v) {
    const pt = st.port;
    foL.extra(API + "get_port", portArgs(v, portGrain(v.from, v.to), {}))
      .then((r) => { if (st.port !== pt || !r || !r.picture) return; pt.data = r; redraw(); });
  }

  // Billing and inventory against the previous period: read only after the current figures, up to 92 days.
  function startOpsCompare() {
    const v = foView(), d = foL.data();
    const want = comparePartsToRead({ days: dayCount(v.from, v.to), have: d, can, asked: st.opAsked });
    if (!want.length) return;
    const p = pnlComparePeriod(v.from, v.to);
    st.opPrevPeriod = p;
    st.opAsked = st.opAsked.concat(want);
    if (want.includes("billing")) st.comparing.billing = true;
    if (want.includes("ops")) st.comparing.inventory = true;
    // TANeSW's allocation for the same earlier window, so both sides of "Allocated ▲/▼" come from one source.
    const pt = st.port;
    if (want.includes("ops") && pt.on && !v.cargo_type) {
      foL.extra(API + "get_port", portArgs({ ...v, from: p.from, to: p.to }, portGrain(p.from, p.to)))
        .then((r) => { if (st.port === pt) { pt.prev = r || pt.prev; redraw(); } });
    }
    for (const part of want) {
      foL.extra(API + "get_kpis", kpiArgs({ ...v, from: p.from, to: p.to }, part), part)
        .then((r) => { if (part === "billing" && v.currency !== st.currency) return; takeCompare(part, r); redraw(); });
    }
  }

  // USD | TZS (21 Dec 2026): only the Billing efficiency card has a currency, so only billing and its comparison are
  // read again; the P&L, the port and the containers stay as they are.
  function setCurrency(c) {
    if (c === st.currency) return;
    st.currency = c; store.set("currency", c);
    delete st.opPrev.billing;
    st.opAsked = st.opAsked.filter((p) => p !== "billing");
    st.comparing.billing = false;
    const token = viewToken();
    askSaved(planNow(false).filter((x) => x.slot === "fo:billing" || x.slot === "cmp:billing")).then((got) => applySaved(token, got));
    foL.reload(foView(), "billing");
    draw();
  }

  // One comparison answer (live, or a saved copy): a failed read keeps what is already there.
  function takeCompare(part, r) {
    if (r) st.opPrev[part] = r;
    if (part === "billing") st.comparing.billing = false;
    if (part !== "billing" && st.opPrev.ops && st.opPrev.alloc) st.comparing.inventory = false;
  }

  // ---- saved copies (instant open, 19 Dec 2026) -----------------------------------------------------------------
  // The view a saved set was asked for: it is only ever drawn under that same view.
  const viewToken = () => JSON.stringify([foView(), win()]);

  // The reads the page is about to make for the current view. Before "who you are" is known (start-up), every part
  // and the port are included: the server answers what it has, the loaders ignore what the view does not use.
  function planNow(startup) {
    const w = win(), v = foView(), known = !!st.me;
    const foParts = !known ? KPI_PARTS
      : [].concat(can("pnl") ? ["pnl"] : [], can("billing") ? ["billing"] : [], can("inventory") ? ["ops", "alloc"] : []);
    return savedPlan({
      startup,
      ov: !known || can("pnl") ? { subsidiary: st.company, from: w.from, to: w.to } : null,
      ovPrev: { subsidiary: st.company, from: w.prev.from, to: w.prev.to },
      grain: trendGrainFor(st.p.kind, w.from, w.to),
      fo: v, foParts,
      portGrain: !known || hasPort() ? portGrain(v.from, v.to) : null,
      cmp: dayCount(v.from, v.to) <= COMPARE_MAX_DAYS ? pnlComparePeriod(v.from, v.to) : null,
    });
  }

  function askSaved(plan) {
    return Promise.resolve(call(API + "get_saved", { requests: JSON.stringify(plan.map((x) => ({ method: x.method, args: x.args }))) }))
      .then((r) => pickSaved(plan, r && r.saved), () => ({}));
  }

  // Draw saved copies under the view they were asked for, never over a live answer that is already in.
  function applySaved(token, got) {
    if (token !== viewToken() || awaiting()) return;
    const w = win(), v = foView(), pt = st.port;
    if (got["ov:pnl"]) ovL.prime({ subsidiary: st.company, from: w.from, to: w.to }, "pnl", got["ov:pnl"]);
    if (got["ov:prev"] && !st.ovPrev) st.ovPrev = got["ov:prev"];
    if (got["ov:series"] && got["ov:series"].pnl && st.ovSeries === undefined) st.ovSeries = got["ov:series"];
    for (const p of KPI_PARTS) if (got[`fo:${p}`]) foL.prime(v, p, got[`fo:${p}`]);  // starts the live comparisons
    if (pt.on && got["fo:port"] && !pt.data) { pt.data = got["fo:port"]; pt.loading = false; }
    if (pt.on && got["cmp:port"] && !pt.prev) pt.prev = got["cmp:port"];
    if (["billing", "ops", "alloc"].some((p) => got[`cmp:${p}`]) && !st.opPrevPeriod) st.opPrevPeriod = pnlComparePeriod(v.from, v.to);
    for (const p of ["billing", "ops", "alloc"]) if (got[`cmp:${p}`] && !st.opPrev[p]) takeCompare(p, got[`cmp:${p}`]);
    redraw();
  }

  // saved = {token, got} from the start-up request; otherwise the saved copies for this view are asked for now.
  // The saved request goes out BEFORE the live reads: the site answers a few requests at a time (Koda: 2 workers x 4
  // threads) and slow live reads would otherwise hold every slot while the quick saved request waits behind them.
  function loadAll(force, saved) {
    if (!force && !saved && !awaiting()) {
      const token = viewToken();
      askSaved(planNow(false)).then((got) => applySaved(token, got));  // answers after the loads below have started
    }
    loadOverview(force); loadFinOps(force);
    if (saved && !awaiting()) applySaved(saved.token, saved.got);
    draw();
  }

  // ---- header pieces -------------------------------------------------------------------------------------------
  function statusFor() {
    if (awaiting()) return { word: "No data", tone: "muted", time: "" };
    const L = st.tab === "overview" ? ovL : foL;
    const d = st.tab === "overview" ? ovL.data().pnl : mergeParts(foL.data());
    const s = L.status();
    const stale = d && d._stale;
    const word = s === "Live" && stale ? "Updating" : s;
    return { word, tone: word === "Live" ? "good" : word === "Updating" ? "warn" : "bad", time: d && d.as_of ? clockFromIso(d.as_of) : "" };
  }

  function setPeriod(np) { st.p = np; loadAll(false); }

  function setCompany(code) {
    st.company = code; store.set("company", code);
    if (!hasCargo()) { st.cargo = ""; st.freight = ""; }
    loadAll(false);
  }

  function filterBar(status) {
    const w = win();
    const ops = st.tab === "operations" && hasCargo() && !awaiting();
    return h("div.sfx-filters", null,
      h("div.sfx-filters-left", null,
        companyControl(st.subs, st.company, setCompany),
        awaiting() ? null : periodControl(st.p, w, setPeriod, (dir) => stepPeriod(st.p, dir)),
        ops ? menuControl("cargo", "Cargo", CARGO, st.cargo, (v) => { st.cargo = v; loadFinOps(false); draw(); }) : null,
        ops ? menuControl("load", "Load", LOAD, st.freight, (v) => { st.freight = v; loadFinOps(false); draw(); }) : null),
      h("div.sfx-head-right", null,
        h(`span.sfx-live.sfx-${status.tone}`, { "aria-live": "polite" }, h("span.sfx-dot-live"), ` ${status.word}${status.time && status.time !== "-" ? " " + status.time : ""}`),
        h("button.btn.btn-default.btn-sm.sfx-refresh", { type: "button", title: "Refresh from ERPNext", "aria-label": "Refresh from ERPNext",
          onclick: () => (st.tab === "overview" ? loadOverview(true) : loadFinOps(true)) || draw() }, frappe.utils.icon ? $(frappe.utils.icon("refresh", "sm"))[0] : "↻")));
  }

  /** Under the tabs: how long the period is and what it is compared with. */
  function periodNote() {
    if (awaiting()) return null;
    const w = win(), days = dayCount(w.from, w.to);
    const bits = [`${days} day${days === 1 ? "" : "s"}${w.running && st.p.kind !== "custom" ? " to date" : ""}`];
    if (st.tab === "operations" && days > COMPARE_MAX_DAYS) bits.push("no comparison beyond 92 days");
    else if (w.prev && w.prev.label) bits.push(`compared with ${w.prev.label}`);
    if (st.tab === "finance" && hasCargo() && (st.cargo || st.freight)) bits.push("the ledger is not filtered by cargo");
    return h("div.sfx-period-note.sfx-muted", null, bits.join("  ·  "));
  }

  // ---- body --------------------------------------------------------------------------------------------------
  function ctxFor() {
    const d = foL.data(), v = foView();
    const prevMerged = mergeParts({ billing: st.opPrev.billing || null, ops: st.opPrev.ops || null, alloc: st.opPrev.alloc || null }) || null;
    const ow = ovWin();
    return {
      explain: openExplain, can, sections: sections(), view: v, days: dayCount(v.from, v.to),
      data: { pnl: d.pnl, merged: mergeParts(d) || null },
      prev: { merged: prevMerged, period: st.opPrevPeriod }, comparing: st.comparing, port: st.port,
      overview: { cur: ovL.data().pnl, prev: st.ovPrev, series: st.ovSeries, win: ow, grain: trendGrainFor(st.p.kind, ow.from, ow.to) },
      sel: st.sel, select: (i) => { st.sel = i; draw(); },
      // USD | TZS on the Billing efficiency card (18 Dec 2026), kept for this user in this browser.
      currency: st.currency, setCurrency,
      // The containers behind a port figure: read on opening, never cached (gateway /kpis/port/containers).
      portList: (list, when) => st.port.data && openPortList((a) => call(API + "get_port_containers", { subsidiary: v.subsidiary, ...a }), st.port.data, list, when, () => reloadPort(v)),
    };
  }

  function body() {
    if (awaiting()) {
      return notice(`${picked().name} is awaiting reports`, "Its ERPNext reports are not connected to this dashboard yet, so there is nothing to show. Choose Silver Entertrade in the company list to see figures.");
    }
    const L = st.tab === "overview" ? ovL : foL;
    if (L.access() === "none") return notice("No access yet — ask the administrator", "Your ERPNext user has no email address, which the dashboard needs. Ask the administrator to add one to your user.");
    const failed = L.status() === "Not updated";
    const banner = failed ? notice("Not updated", `${L.message() || "Figures could not be loaded."} The figures below, if any, are the last ones read for exactly this view.`, "Try again", () => (st.tab === "overview" ? loadOverview(true) : loadFinOps(true)), "warn") : null;
    const ctx = ctxFor();
    if (st.tab === "finance" && !can("pnl")) return notice("No finance figures on this account", "Your account does not include the profit and loss figures. Ask your administrator if you need them.");
    if (st.tab === "overview" && !can("pnl")) return notice("No finance figures on this account", "Your account does not include the profit and loss figures. Billing and containers are on the Operations tab.");
    const content = failed && !(st.tab === "overview" ? ctx.overview.cur : st.tab === "finance" ? ctx.data.pnl : ctx.data.merged) ? null
      : st.tab === "overview" ? renderOverview(ctx) : st.tab === "finance" ? renderFinance(ctx) : renderOperations(ctx);
    return h("div", null, banner, content);
  }

  function draw() {
    // A redraw rebuilds the page: details the reader opened ("By charge", "View inventory detail") stay open.
    const opened = new Set([...root.querySelectorAll("details[open] > summary")].map((x) => x.textContent));
    drawPage();
    for (const x of root.querySelectorAll("details > summary")) if (opened.has(x.textContent)) x.parentNode.open = true;
  }

  function drawPage() {
    root.innerHTML = "";
    if (st.fatal) { root.appendChild(st.fatal); return; }
    if (!st.me) { root.appendChild(h("div.sfx-skel", { style: { height: "300px" } })); return; }
    root.appendChild(filterBar(statusFor()));
    root.appendChild(h("div.sfx-tabs", { role: "tablist" }, tabs().map((t) => h(`button.sfx-tab${t === st.tab ? ".active" : ""}`,
      { type: "button", role: "tab", "aria-selected": String(t === st.tab), onclick: () => { st.tab = t; store.set("tab", t); draw(); } }, TAB_NAMES[t]))));
    const note = periodNote();
    if (note) root.appendChild(note);
    root.appendChild(h("div.sfx-body", null, body()));
  }

  // ---- start ---------------------------------------------------------------------------------------------------
  if (window.frappe && frappe.router && frappe.router.on) frappe.router.on("change", closePopover);
  draw();

  // Who you are and the company list decide the tabs and the company.
  function init(me, subs) {
    st.me = me;
    st.subs = (subs && subs.subsidiaries) || [];
    if (!st.subs.find((x) => x.code === st.company)) {
      const first = st.subs.find((x) => x.has_token) || st.subs[0];
      st.company = first ? first.code : null;
    }
    // Remembered, so the next open's first request already carries this company's saved figures.
    if (st.company) store.set("company", st.company);
    if (!tabs().includes(st.tab)) st.tab = tabs()[0] || "overview";
  }

  // Instant open (A + B, 19 Dec 2026): ONE quick request for the saved who-you-are, company list and the figures of
  // the remembered company and period; they are drawn at once and the live reads start straight away, without waiting
  // for the live who-you-are. The live answers then confirm it (or, if anything changed, the page reloads the view).
  let ready = false;
  const startToken = viewToken();
  const startPlan = st.company ? planNow(true) : savedPlan({ startup: true, fo: {}, foParts: [] });
  askSaved(startPlan).then((got) => {
    if (ready || !got.me || !got.subs) return;
    init(got.me, got.subs);
    ready = true;
    if (!st.company) { draw(); return; }
    // The opening request only covers the remembered view; if none was remembered (first visit) or it changed, the
    // saved copies for the chosen view are asked for now.
    loadAll(false, startToken === viewToken() ? { token: startToken, got } : null);
  });

  Promise.all([call(API + "get_me", {}), call(API + "get_subsidiaries", {})]).then(([me, subs]) => {
    const err = (me && me.errors && me.errors[0]) || (!me ? { code: "upstream_error", message: "Figures could not be loaded; try again" } : null);
    if (err) {
      // Saved figures already on screen stay there; their own reads say "Not updated" if the gateway is down.
      if (ready && err.code !== "no_app_account") { draw(); return; }
      st.fatal = err.code === "no_app_account"
        ? notice("No access yet — ask the administrator", "Your ERPNext user has no email address, which the dashboard needs. Ask the administrator to add one to your user.")
        : notice("Not updated", err.message, "Try again", () => location.reload(), "warn");
      draw();
      return;
    }
    const before = JSON.stringify([st.company, st.me && st.me.sections, features()]);
    init(me, subs);
    if (!st.company) { st.fatal = notice("No companies on this account", "Ask the administrator to give your account at least one company."); draw(); return; }
    const changed = !ready || JSON.stringify([st.company, st.me.sections, features()]) !== before;
    ready = true;
    if (changed) loadAll(false); else draw();
  });
}
