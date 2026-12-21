// At most MAX_READS live reads at once (21 Dec 2026; 4 -> 2 on 22 Dec 2026). Each read is a background job
// (background_call.js) that holds one of the site's background workers until the gateway answers, up to a minute or
// more on a period nobody has opened yet, and one page opens with about 14 of them. Two at a time keeps one person's
// dashboard from filling the background queue that email, reports and scheduled jobs also use.
//
// createGate(call) returns scope(name): the same call(method, args), but queued. The rules:
// - the reads of the tab on screen go first (`front` names its scope), then the rest, each in the order asked;
// - "who you are" and the container list a person has just opened go before both;
// - the same read asked twice while it is waiting or running is sent once and answers both (Overview and Finance ask
//   for the same P&L);
// - get_saved never waits: it only reads the site's cache, and it is what draws the page at once;
// - scope.drop() forgets that scope's reads that have not started (the view changed). Their promises never settle:
//   nothing may be drawn, or marked as failed, for a view nobody is looking at.
export const MAX_READS = 2;
const NO_WAIT = /\.get_saved$/;
const FIRST = /\.(get_me|get_subsidiaries|get_port_containers)$/;

export function createGate(call, { max = MAX_READS, front = () => "" } = {}) {
  const queue = [];   // reads waiting for a slot, oldest first
  const live = new Map();  // key -> read, waiting or running
  let running = 0;

  const rank = (r) => (FIRST.test(r.method) ? 2 : r.waiters.some((w) => w.scope === front()) ? 1 : 0);

  function pump() {
    while (running < max && queue.length) {
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (rank(queue[i]) > rank(queue[best])) best = i;
      start(queue.splice(best, 1)[0]);
    }
  }

  function start(r) {
    running++;
    const finish = (how) => (value) => {
      running--;
      live.delete(r.key);
      for (const w of r.waiters) w[how](value);
      pump();
    };
    let p;
    try { p = Promise.resolve(call(r.method, r.args)); } catch (e) { p = Promise.reject(e); }
    p.then(finish("resolve"), finish("reject"));
  }

  return function scope(name) {
    const ask = (method, args) => {
      if (NO_WAIT.test(method)) return call(method, args);
      return new Promise((resolve, reject) => {
        const key = JSON.stringify([method, args]);
        const waiter = { scope: name, resolve, reject };
        const same = live.get(key);
        if (same) { same.waiters.push(waiter); return; }
        const r = { key, method, args, waiters: [waiter] };
        live.set(key, r);
        queue.push(r);
        pump();
      });
    };
    ask.drop = () => {
      for (let i = queue.length - 1; i >= 0; i--) {
        const r = queue[i];
        r.waiters = r.waiters.filter((w) => w.scope !== name);
        if (!r.waiters.length) { queue.splice(i, 1); live.delete(r.key); }
      }
    };
    return ask;
  };
}
