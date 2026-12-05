// What the Operations tab shows (the phone's OperationsScreen + BillingCard + InventoryCard, same rules): Billing
// Efficiency (USD or TZS) and Inventory Movement (containers), each against the previous period. Figures are the gateway's.
import { pick, targetRateText } from "./rules/kpi.js";
import { ccyOf, moneyExact, moneyShort, moveText, none, int } from "./rules/money.js";
import { formatRange } from "./finance_model.js";
import { allocatedTotal } from "./rules/port.js";

export const COMPARE_MAX_DAYS = 92;

// Which previous-period parts to read now. Billing and inventory are decided separately, each once its current
// figures have arrived, whatever order they arrive in (a single "started" flag lost billing's comparison whenever
// inventory answered first). `have` = current parts on screen; `asked` = parts already requested for this view.
export function comparePartsToRead({ days, have, can, asked }) {
  if ((days ?? 0) > COMPARE_MAX_DAYS) return [];
  const out = [];
  if (can("billing") && have.billing && !asked.includes("billing")) out.push("billing");
  if (can("inventory") && have.ops && have.alloc && !asked.includes("ops")) out.push("ops", "alloc");
  return out;
}

function num(payload, section, code) {
  const c = pick(payload && payload.sections, section, code);
  return c && !c.error && typeof c.value === "number" ? c.value : null;
}

function has(payload, section) {
  const cards = payload && payload.sections && payload.sections[section];
  return Array.isArray(cards) && cards.length > 0;
}

const allowed = (sections, s) => (sections || []).includes("*") || (sections || []).includes(s);

// Inventory dial bands (phone InventoryCard): 100% on target, 80% close.
const word = (p) => (p === null ? "" : p >= 100 ? "On target" : p >= 80 ? "Close to target" : "Behind target");
const tone = (p) => (p === null ? "muted" : p >= 100 ? "good" : p >= 80 ? "warn" : "bad");

function billingModel(cur, prev, prevLabel, wanted) {
  const v = (code) => num(cur, "billing", code);
  // The currency the cards came back in (18 Dec 2026); it differs from the one asked for only while ERPNext's script is older.
  const ccy = ccyOf(pick(cur && cur.sections, "billing", "net_expected_billing"));
  const usdShort = moneyShort(ccy), usdExact = moneyExact(ccy);
  const sameCcy = !prev || ccyOf(pick(prev.sections, "billing", "net_expected_billing")) === ccy;
  const variance = v("billing_variance") ?? 0;
  const waivers = v("eligible_waivers");
  const now = v("net_expected_billing"), then = prev && sameCcy ? num(prev, "billing", "net_expected_billing") : null;
  const text = moveText(now, then, usdShort);
  return {
    ccy, short: usdShort, exact: usdExact, prevSameCcy: sameCcy,
    currencyNote: wanted && wanted !== ccy && now !== null ? `${wanted} figures are not available from ERPNext yet, so these are in ${ccy}.` : null,
    expected: v("expected_billable"), waivers, netExpected: now, invoiced: v("net_invoiced"), variance,
    collected: v("collected_amount"), outstanding: v("outstanding_amount"),
    billingRate: v("billing_realization_rate"), collectionRate: v("collection_realization_rate"),
    varianceText: `${variance >= 0 ? "+" : "−"}${usdExact(Math.abs(variance))}`,
    waiversText: `− ${usdExact(Math.abs(waivers ?? 0))}`,
    charges: (cur && cur.billing_by_charge ? cur.billing_by_charge : []).filter((c) => c.expected || c.invoiced),
    compare: text && !none(now) && !none(then) ? { label: `${prevLabel} (${usdShort(then)})`, text, better: now >= then } : null,
  };
}

function inventoryModel(cur, prev, prevLabel, cargo, port, portPrev, prevFrom, from) {
  const card = (code) => pick(cur.sections, "operations", code);
  const erpAlloc = card("total_allocation"), rec = card("receiving");
  // Port (TANeSW), as on the phone: TANeSW's stored allocation against ERPNext's target, unless a cargo filter is on
  // (the target splits 60/40, the TANeSW total does not) or TANeSW has nothing stored, or its records start after
  // the period does (20 Dec 2026: Year read 4,000 from TANeSW, which starts in July, against 8,000 in ERPNext).
  const tAlloc = port ? allocatedTotal(port.allocation).total : null;
  // Same rule as the earlier-window check below: a missing earliest_arrival counts as covering (the gateway always
  // sends it; see prevCovered).
  const curFrom = from || (cur.period && cur.period.from) || null;
  const startsLate = !!(port && port.allocation && port.allocation.earliest_arrival && curFrom && port.allocation.earliest_arrival.slice(0, 10) > curFrom);
  const useT = tAlloc !== null && !cargo && !startsLate;
  const alloc = useT ? { ...(erpAlloc || {}), value: tAlloc } : erpAlloc;
  const dial = (title, c, color, code) => {
    const pct = c && c.target ? ((c.value ?? 0) / c.target) * 100 : null;
    return { title, code, color, value: c ? c.value : null, valueText: `${int(c ? c.value : null)} containers`, pct,
      pctText: c && c.target ? targetRateText(c.value, c.target) : "-", status: word(pct), tone: tone(pct) };
  };
  const split = ["local", "transit"].map((k) => {
    const a = card(`allocation_${k}`), r = card(`received_${k}`);
    return { name: k === "local" ? "Local cargo" : "Transit cargo", share: k === "local" ? "60%" : "40%",
      allocated: a ? { value: a.value, target: a.target, code: a.code } : undefined,
      received: r ? { value: r.value, target: r.target, code: r.code } : undefined };
  }).filter((x) => x.allocated || x.received);
  const pv = (code) => (prev ? num(prev, "operations", code) : null);
  // TANeSW's earlier total only counts when its records cover the whole earlier window (stored from earliest_arrival).
  const prevCovered = (pp) => !!(pp && pp.allocation) && !(pp.allocation.earliest_arrival && prevFrom && pp.allocation.earliest_arrival > prevFrom);
  const allocPrev = useT ? (prevCovered(portPrev) ? allocatedTotal(portPrev.allocation).total : null) : pv("total_allocation");
  const a = moveText(alloc ? alloc.value : null, allocPrev, int);
  const r = moveText(rec ? rec.value : null, pv("receiving"), int);
  const yard = card("stock_at_yard");
  return {
    target: alloc ? alloc.target ?? null : null,
    allocSource: useT ? "tanesw" : "erp", erpAllocated: erpAlloc ? erpAlloc.value : null, allocPrev,
    dials: [dial(useT ? "Allocated (TANeSW)" : "Allocated", alloc, "blue", "total_allocation"), dial("Received", rec, "green", "receiving")],
    delivered: num(cur, "operations", "delivery"), diverted: num(cur, "operations", "diverted"),
    inYard: num(cur, "operations", "stock_at_yard"), yardCapacity: yard ? yard.target ?? null : null,
    split,
    splitNote: split.length ? "" : cargo
      ? "A cargo type is selected, so the Local / Transit split does not apply. Choose All cargo to see it."
      : "The report did not return a Local / Transit split for this period.",
    compare: a || r ? { label: prevLabel, text: [a ? `Allocated ${a}` : "", r ? `Received ${r}` : ""].filter(Boolean).join("  ·  "), better: null } : null,
  };
}

export function operationsModel({ cur, prev, prevPeriod, cargo, days, sections, port = null, portPrev = null, currency = "USD", from = null }) {
  const prevLabel = prevPeriod ? formatRange(prevPeriod.from, prevPeriod.to) : "";
  return {
    compareAllowed: (days ?? 0) <= COMPARE_MAX_DAYS,
    prevLabel,
    billing: allowed(sections, "billing") && has(cur, "billing") ? billingModel(cur, prev, prevLabel, currency) : null,
    inventory: allowed(sections, "inventory") && has(cur, "operations") ? inventoryModel(cur, prev, prevLabel, cargo, port, portPrev, prevPeriod ? prevPeriod.from : null, from) : null,
  };
}
