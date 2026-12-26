import type { InboxTab } from "../data/prefs.ts";

/** The whole order after the tabs in sight were moved: one that is not showing here keeps its place. */
export function movedTabs(order: readonly InboxTab[], shown: readonly InboxTab[]): InboxTab[] {
  const next = [...shown];
  return order.map((v) => (shown.includes(v) ? (next.shift() ?? v) : v));
}

/** `shown` with one tab moved a place to the left (-1) or right (1). */
export function nudged(shown: readonly InboxTab[], tab: InboxTab, by: -1 | 1): InboxTab[] {
  const out = [...shown];
  const at = out.indexOf(tab);
  const other = out[at + by];
  if (at < 0 || !other) return out;
  out[at] = other;
  out[at + by] = tab;
  return out;
}
