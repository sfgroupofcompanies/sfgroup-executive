// frappe.call as a promise that always settles: a failed call resolves null (the page shows "Not updated").
//
// 20 Dec 2026: Frappe's request code calls `error` for most failures but NOT for all of them. A 401 (session
// expired) goes to its session-expired handler, and server exceptions it knows (QueryTimeoutError and others) go to
// their own message box; neither calls `error`. The page then waited forever and kept saying "Updating" over
// whatever copy it already had. `always` runs after every request, answered or failed, so it settles the rest.
export function frappeCall(method, args, frappeApi = globalThis.frappe) {
  return new Promise((resolve) => {
    let done = false;
    const settle = (value) => { if (!done) { done = true; resolve(value); } };
    try {
      frappeApi.call({
        method, args, freeze: false,
        callback: (r) => settle(r ? r.message : null),
        error: () => settle(null),
        always: () => settle(null),
      });
    } catch (e) {
      settle(null);
    }
  });
}
