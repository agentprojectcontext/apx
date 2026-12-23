import type { TaskWorkEntry } from "@apx/protocol";

/** Two pages of a task's work as one, newest first: a line read again takes the place of its older copy. */
export function joinWork(had: TaskWorkEntry[], page: TaskWorkEntry[]): TaskWorkEntry[] {
  const again = new Set(page.map((e) => e.id));
  const rest = had.filter((e) => !again.has(e.id));
  const newest = had[0] && page[0] && page[0].at < had[0].at ? [...rest, ...page] : [...page, ...rest];
  return newest.sort((a, b) => b.at.localeCompare(a.at));
}
