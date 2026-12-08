// The containers behind one port figure (phone ui/port.tsx PortListSheet, 6 Dec 2026): what each list is, and what
// the list window shows for an answer from /kpis/port/containers. Each row is the phone's own containerLine.
import { cardCount, containerLine } from "./rules/port.js";

/** What each list is, in one sentence, shown above its containers (same words as the phone). */
export const PORT_LISTS = {
  at_port: { title: "At the port", meaning: "Containers discharged for us that have not yet gated out of the port terminal, longest at the port first. Diverted boxes, and boxes TANeSW removed from our allocation, are not counted." },
  free_ending: { title: "Free days ending", meaning: "Still at the port with 2 free days or fewer left: move these soon or port storage starts. Local cargo has 5 free days, transit 15; day 1 is the discharge day." },
  over_free: { title: "Over free days", meaning: "Still at the port past their free days, so port storage is being charged. Most days over first." },
  on_road: { title: "On the road", meaning: "Left the port and not yet carried in at our ICD. The trip usually takes about two hours." },
};

/** state: loading | failed | empty | rows. A failed read (null, or containers null) is never shown as an empty list. */
export function portListModel(resp, list, when, loading) {
  const base = { title: `${PORT_LISTS[list].title}, ${when}`, meaning: PORT_LISTS[list].meaning };
  const rows = resp ? resp.containers : undefined;
  if (loading && !rows) return { ...base, state: "loading" };
  if (!resp || !Array.isArray(rows)) return { ...base, state: "failed", text: "The TANeSW site did not answer. Close this and open the figure again." };
  if (!rows.length) return { ...base, state: "empty", text: "No containers in this list right now." };
  const total = resp.total ?? rows.length;
  const count = `${total} container${total === 1 ? "" : "s"}${resp.truncated ? `, the first ${rows.length} shown` : ""}`;
  return { ...base, state: "rows", count, rows: rows.map((c) => containerLine(c, list)) };
}

/** The list is read live, the card earlier: true when their counts differ. A failed list proves nothing. */
export function listDiffers(resp, picture, list) {
  return !!(resp && picture && Array.isArray(resp.containers) && typeof resp.total === "number" && cardCount(picture, list) !== resp.total);
}
