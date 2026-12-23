import { ahead } from "../format.ts";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n/index.ts";

const line = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? "";

/** Where a task is, in a line: what its agent last said, else what it is for. */
export const standing = (task: Task): string => line(task.summary) || line(task.goal) || line(task.description);

/** What to say before that line when the task is not simply going. */
export function viewWord(task: Task): string | undefined {
  if (task.state === "dropped") return t(task.outcome === "expired" ? "tkOutcomeExpired" : "tkStateDropped");
  if (task.view === "waiting") return t("tkAwaitsYou");
  if (task.view === "paused") return t("tkStopped");
  if (task.view === "scheduled" && task.start_at) return t("tkStarts", { when: ahead(task.start_at) });
  if (task.view === "queued") return t("tkQueued");
  return undefined;
}

/** What it waits on the owner for: the words that came with the latest "waits for you". */
export function waitingAsk(events: ReadonlyArray<{ data: Record<string, unknown> }> = []): string {
  const mark = events.findLast((e) => e.data.awaits_owner !== undefined);
  return mark?.data.awaits_owner === true && typeof mark.data.note === "string" ? mark.data.note.trim() : "";
}
