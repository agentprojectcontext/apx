import { ahead, untilDay } from "../format.ts";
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
  if (activeNow(task)) return t("tkUntil", { day: untilDay(task.active_until).day });
  return undefined;
}

/** Whether it is following something until a date (DECISIONS.md#d-335). */
export const activeNow = (task: Task): task is Task & { active_until: string } =>
  task.state === "open" && Boolean(task.active_until) && !task.paused_at && task.status !== "review";

/** When it looks again by itself: not while it waits for the owner, nor a time already past. */
export const looksAgain = (task: Task, now = Date.now()): string | undefined =>
  activeNow(task) &&
  task.view !== "waiting" &&
  task.look_at &&
  task.look_at < task.active_until &&
  Date.parse(task.look_at) > now
    ? task.look_at
    : undefined;

const DAY = 86_400_000;
/** A week more than its end now, a month from today at most; undefined when it already lasts that long. */
export function weekMore(until: string, now = Date.now()): string | undefined {
  const more = Math.min(Math.max(Date.parse(until), now) + 7 * DAY, now + 31 * DAY);
  return more - Date.parse(until) < DAY ? undefined : new Date(more).toISOString();
}

/** What it waits on the owner for: the words that came with the latest "waits for you". */
export function waitingAsk(events: ReadonlyArray<{ data: Record<string, unknown> }> = []): string {
  const mark = events.findLast((e) => e.data.awaits_owner !== undefined);
  return mark?.data.awaits_owner === true && typeof mark.data.note === "string" ? mark.data.note.trim() : "";
}
