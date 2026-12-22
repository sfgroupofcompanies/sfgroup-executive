// Reads made in the background (22 Dec 2026), so a slow read never holds one of the site's web workers.
//
// createBackgroundCall(call) returns send(method, args): the same promise as call(method, args) (the answer, or null
// when it failed), but for the reads that go to the gateway it
//   1. asks the server to start the read (api.start_read), which puts it on the background queue and answers at once;
//   2. waits for the job: Frappe's live updates say when it is done (event READ_EVENT), and the answers are also
//      collected every few seconds (api.get_reads), because live updates can be off or reconnecting;
//   3. takes the read back (api.take_over) when no worker has started it after QUEUE_WAIT_MS, and the server makes it
//      directly, as before background reads (22 Dec 2026: Koda's one long-queue worker was busy for minutes with
//      other jobs);
//   4. gives up after WAIT_MS with null, so the page shows "Not updated" instead of waiting forever.
// Every other method (get_saved) is passed straight to call. If the server could not queue the job it makes the read
// on the spot and start_read already carries the answer.
import { frappeCall } from "./frappe_call.js";

const API = "sfgroup_executive.api.";
export const BACKGROUND = new Set(["get_me", "get_subsidiaries", "get_kpis", "get_series", "get_port", "get_port_containers"]);
export const READ_EVENT = "sfexec_read";
export const POLL_MS = [1000, 2000, 3000]; // after the read starts; then every 3 s while any read is waiting
export const QUEUE_WAIT_MS = 8000;         // a read no worker has started by then is made directly instead
export const WAIT_MS = 6 * 60 * 1000;      // longer than the server's job limit (the settings' timeout + 60 s, at most 350 s)
const MAX_IDS = 40;                        // api.READ_MAX_IDS

export function createBackgroundCall(call = frappeCall, {
  realtime = globalThis.frappe && globalThis.frappe.realtime,
  setTimer = (f, ms) => setTimeout(f, ms),
  clearTimer = (t) => clearTimeout(t),
  now = () => Date.now(),
  pollMs = POLL_MS,
  waitMs = WAIT_MS,
  queueWaitMs = QUEUE_WAIT_MS,
} = {}) {
  const waiting = new Map(); // read id -> { resolve, since }
  let timer = null;
  let step = 0;
  let asking = false;
  let again = false;
  let listening = false;

  function settle(id, value) {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    w.resolve(value);
  }

  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (!waiting.size) { step = 0; return; }
    timer = setTimer(collect, pollMs[Math.min(step, pollMs.length - 1)]);
    step++;
  }

  async function collect() {
    if (asking) { again = true; return; }
    if (!waiting.size) return;
    asking = true;
    const ids = [...waiting.keys()].slice(0, MAX_IDS);
    let got = null;
    try { got = await call(API + "get_reads", { ids: JSON.stringify(ids) }); } catch (e) { got = null; }
    asking = false;
    const reads = got && got.reads;
    if (reads && typeof reads === "object") {
      for (const id of ids) {
        if (!(id in reads)) continue;
        const r = reads[id];
        if (r === null) settle(id, null);                              // unknown or expired: stop waiting
        else if (r && typeof r === "object" && "answer" in r) settle(id, r.answer);
        else if (r && r.pending && !r.started) takeOver(id);
      }
    }
    // A failed get_reads call changes nothing: the next one asks again. Reads waiting too long end as failed.
    const t = now();
    for (const [id, w] of [...waiting]) if (t - w.since > waitMs) settle(id, null);
    if (again) { again = false; collect(); return; }
    schedule();
  }

  function takeOver(id) {
    const w = waiting.get(id);
    if (!w || w.taking || now() - w.since < queueWaitMs) return;
    w.taking = true;
    Promise.resolve(call(API + "take_over", { read_id: id })).catch(() => null).then((r) => {
      if (r && typeof r === "object" && "answer" in r) settle(id, r.answer);
      else if (!r) settle(id, null);                                   // the direct read failed: "Not updated"
      // {"pending": true}: a worker started it meanwhile; keep waiting for it
    });
  }

  function listen() {
    if (listening || !realtime || typeof realtime.on !== "function") return;
    listening = true;
    try {
      realtime.on(READ_EVENT, (msg) => { if (msg && waiting.has(msg.id)) collect(); });
    } catch (e) { /* no live updates: the timer still collects */ }
  }

  return function send(method, args) {
    const name = typeof method === "string" && method.startsWith(API) ? method.slice(API.length) : "";
    if (!BACKGROUND.has(name)) return call(method, args);
    listen();
    return Promise.resolve(call(API + "start_read", { method: name, args: JSON.stringify(args || {}) }))
      .catch(() => null)
      .then((r) => {
        if (!r || typeof r !== "object") return null;
        if ("answer" in r) return r.answer; // made on the spot: no background queue
        if (!r.id) return null;
        return new Promise((resolve) => {
          const first = waiting.size === 0;
          waiting.set(r.id, { resolve, since: now() });
          if (first) { step = 0; schedule(); }
        });
      });
  };
}
