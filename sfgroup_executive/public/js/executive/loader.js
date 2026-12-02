// Reads the four KPI parts for one view (company + dates + filters) side by side and hands each to the page as it
// arrives. The one rule that matters: an answer is only ever used for the view it was asked for. Switching company
// or period while reads are in flight never draws the old answer under the new label (the 11 Nov 2026 stale-figure
// bug on the phone). `call(method, args)` is injected (frappe.call on the page, a fake in tests).

const METHOD = "sfgroup_executive.api.get_kpis";
// Which section of the answer carries each part's figures.
const PART_SECTION = { pnl: "pnl", billing: "billing", ops: "operations", alloc: "operations" };

export function viewKey(view) {
  return JSON.stringify([view.subsidiary, view.from, view.to, view.cargo_type || "", view.freight || "", view.currency === "TZS" ? "TZS" : ""]);
}

// What one part's figures depend on: the view, with the currency for billing only (no other part has one).
function partKey(view, part) {
  return viewKey(part === "billing" ? view : { ...view, currency: "" });
}

function newRefreshId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function hasFigures(payload, part) {
  const cards = payload && payload.sections && payload.sections[PART_SECTION[part]];
  return Array.isArray(cards) && cards.length > 0;
}

// Arguments for one get_kpis read. monthly is always on: the gateway's cache key includes it, and the pre-load
// and the phone read every part with it, so a read without it misses the pre-loaded copy (19 Dec 2026).
export function kpiArgs(view, part, opts = {}) {
  return {
    subsidiary: view.subsidiary, from_date: view.from, to_date: view.to, part,
    cargo_type: view.cargo_type || "", freight: view.freight || "",
    monthly: 1, force_refresh: opts.force ? 1 : 0, refresh_id: opts.refreshId || "",
    // Billing Efficiency in USD or TZS (18 Dec 2026); no other part has a currency.
    ...(part === "billing" && view.currency === "TZS" ? { currency: "TZS" } : {}),
  };
}

// The Overview trend and the TANeSW port figures, built the same way for the live read and its saved copy.
export function seriesArgs(view, grain) {
  return { subsidiary: view.subsidiary, from_date: view.from, to_date: view.to, grain, part: "pnl" };
}

export function portArgs(view, grain, opts = {}) {
  return { subsidiary: view.subsidiary, from_date: view.from, to_date: view.to, grain, force_refresh: opts.force ? 1 : 0 };
}

// A part the gateway answered with a kept copy (`_stale`: it is reading ERPNext again in the background) is asked
// for again this often, up to STALE_TRIES times, until the fresh answer replaces it. Same rule as the phone
// (hooks/data.ts STALE_POLL_MS). 20 Dec 2026: the page asked once and then showed "Updating" with the kept copy
// until someone pressed refresh, even though the gateway had the fresh answer a minute later.
export const STALE_POLL_MS = 15000;
export const STALE_TRIES = 12;

export function createLoader(call, timers = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) }) {
  let view = null;          // what is on screen; each part's answers are matched to it with partKey
  let polls = [];           // [part, timer] of the stale re-asks for `view`
  let parts = [];
  let data = {};            // part -> payload, for `view` only
  let failed = {};          // part -> error {code, message}
  let answered = new Set();
  const kept = new Map();   // part + partKey -> payload: last good answers, reused only for the SAME view
  const listeners = [];

  function emit(k, part, payload) {
    for (const cb of listeners) cb(k, part, payload);
  }

  function settle(k, part, payload) {
    if (k !== partKey(view, part)) return;  // asked for another view (or currency): drop it
    answered.add(part);
    const errs = payload && Array.isArray(payload.errors) ? payload.errors : null;
    if (!payload || (errs && errs.length && !hasFigures(payload, part))) {
      failed[part] = (errs && errs[0]) || { code: "upstream_error", message: "Figures could not be loaded; try again" };
      // A failed refresh keeps the last good answer for this same view on screen.
      if (!data[part]) data[part] = null;
    } else {
      delete failed[part];
      data[part] = hasFigures(payload, part) ? payload : null;
      if (data[part]) {
        kept.set(part + k, payload);
      }
    }
    emit(k, part, payload);
    if (payload && payload._stale && hasFigures(payload, part)) askAgain(k, part, 1);
  }

  // Ask again for a part that came back as a kept copy. A re-ask that fails or is still kept changes nothing on
  // screen except through settle; after STALE_TRIES the kept copy stays, still marked "Updating".
  function askAgain(k, part, n) {
    if (n > STALE_TRIES) return;
    const t = timers.setTimeout(() => {
      if (k !== partKey(view, part)) return;
      let pending;
      try { pending = Promise.resolve(call(METHOD, kpiArgs(view, part))); } catch (e) { pending = Promise.reject(e); }
      pending.then((payload) => {
        if (k !== partKey(view, part) || !payload || !hasFigures(payload, part)) { if (k === partKey(view, part)) askAgain(k, part, n + 1); return; }
        if (payload._stale) { askAgain(k, part, n + 1); return; }
        settle(k, part, payload);
      }, () => { if (k === partKey(view, part)) askAgain(k, part, n + 1); });
    }, STALE_POLL_MS);
    polls.push([part, t]);
  }

  function stopPolls(part) {
    for (const [p, t] of polls) if (!part || p === part) timers.clearTimeout(t);
    polls = part ? polls.filter(([p]) => p !== part) : [];
  }

  function read(part, opts) {
    const k = partKey(view, part);
    let pending;
    try { pending = Promise.resolve(call(METHOD, kpiArgs(view, part, opts))); } catch (e) { pending = Promise.reject(e); }
    pending.then((payload) => settle(k, part, payload), () => settle(k, part, null));
  }

  function showKept(part) {
    const k = partKey(view, part);
    if (kept.has(part + k)) emit(k, part, kept.get(part + k));
  }

  return {
    onPart(cb) { listeners.push(cb); },
    currentKey() { return view && viewKey(view); },

    load(next, wanted, opts = {}) {
      stopPolls();
      if (call.drop) call.drop();  // the earlier view's reads still waiting for a slot (gate.js)
      view = next;
      parts = wanted.slice();
      answered = new Set();
      failed = {};
      data = {};
      for (const p of parts) data[p] = kept.get(p + partKey(view, p)) || null;
      parts.forEach(showKept);
      const refreshId = opts.force ? newRefreshId() : "";
      for (const part of parts) read(part, { force: opts.force, refreshId });
    },

    // One part again, for a view that differs only in what that part depends on (billing's currency). The other
    // parts stay on screen, and their reads still on the way are kept (21 Dec 2026).
    reload(next, part) {
      if (!parts.includes(part)) return;
      stopPolls(part);
      view = next;
      answered.delete(part);
      delete failed[part];
      data[part] = kept.get(part + partKey(view, part)) || null;
      showKept(part);
      read(part, {});
    },

    // A saved copy of one part (get_saved): shown at once while the live read is on its way. Ignored for another
    // view or part, without figures, or once the live answer is in: a saved copy never replaces a live one.
    prime(v, part, payload) {
      if (!view || partKey(v, part) !== partKey(view, part) || !parts.includes(part) || answered.has(part) || !hasFigures(payload, part)) return;
      data[part] = payload;
      emit(partKey(view, part), part, payload);
    },

    // A further read for the current view (previous period, series). Resolves null if the view changed meanwhile or
    // the read failed, so a caller can never draw it under another view. `part` = "billing" also ties it to the currency.
    extra(method, args, part = "") {
      const k = partKey(view, part);
      let pending;
      try { pending = Promise.resolve(call(method, args)); } catch (e) { pending = Promise.reject(e); }
      return pending.then((r) => (k === partKey(view, part) && r && !(Array.isArray(r.errors) && r.errors.length && !r.sections && !r.blocks) ? r : null),
              () => null);
    },

    data() {
      const out = {};
      for (const p of Object.keys(PART_SECTION)) out[p] = data[p] || null;
      return out;
    },

    status() {
      if (Object.keys(failed).length) return "Not updated";
      if (parts.some((p) => !answered.has(p))) return "Updating";
      return "Live";
    },

    access() {
      return Object.values(failed).some((e) => e.code === "no_app_account") ? "none" : "ok";
    },

    message() {
      const e = Object.values(failed)[0];
      return e ? e.message : "";
    },
  };
}
