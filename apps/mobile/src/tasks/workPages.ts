// Synced from apps/web/src/tasks/workPages.ts by scripts/sync-design-assets.mjs.
import type { TaskWorkEntry } from "../../../../packages/protocol/src/index.ts";

/** Two pages of a task's work as one, newest first: a line read again takes the place of its older copy. */
export function joinWork(had: TaskWorkEntry[], page: TaskWorkEntry[]): TaskWorkEntry[] {
  const again = new Set(page.map((e) => e.id));
  const rest = had.filter((e) => !again.has(e.id));
  const newest = had[0] && page[0] && page[0].at < had[0].at ? [...rest, ...page] : [...page, ...rest];
  // Moments sort as text; the locale's rules are slow on a phone.
  return newest.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
