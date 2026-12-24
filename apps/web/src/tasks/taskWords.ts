import type { Task } from "@apx/protocol";
import { aheadLabel, untilDay } from "../common/format.ts";
import type { T } from "../i18n/index.ts";

const line = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? "";

/** Where a task is, in a line: what its agent last said, else what it is for. */
export const standing = (task: Task): string => line(task.summary) || line(task.goal) || line(task.description);

/** What to say before that line when the task is not simply going: it waits for the owner, is stopped, starts later. */
export function viewWord(task: Task, t: T): string | undefined {
  if (task.state === "dropped") return t(task.outcome === "expired" ? "tasks.outcome.expired" : "tasks.dropped");
  if (task.view === "waiting") return t("tasks.awaitsYou");
  if (task.view === "paused") return t("taskPanel.view.paused");
  if (task.view === "scheduled" && task.start_at) return t("tasks.row.starts", { when: aheadLabel(task.start_at) });
  if (task.view === "queued") return t("taskPanel.view.queued");
  if (activeNow(task)) return t("taskPanel.until", { day: untilDay(task.active_until).day });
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
