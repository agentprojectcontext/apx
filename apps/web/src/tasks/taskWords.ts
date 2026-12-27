import type { Task } from "@apx/protocol";
import { restOf } from "@apx/protocol/task-talk";
import { aheadLabel, sinceDay, untilDay } from "../common/format.ts";
import type { T } from "../i18n/index.ts";
import { agentKeeps } from "./taskLists.ts";

const line = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? "";

/** Where a task is, in a line: what its agent last said, else what it is for. */
export const standing = (task: Task): string => line(task.summary) || line(task.goal) || line(task.description);

type Tone = "neutral" | "brand" | "violet" | "info" | "warning";

/** How a task stands, always said and in the same words wherever it shows (DECISIONS.md#d-355). */
export function stateOf(task: Task, t: T): { word: string; tone: Tone } {
  if (task.state === "dropped")
    return { word: t(task.outcome === "expired" ? "tasks.outcome.expired" : "tasks.dropped"), tone: "neutral" };
  if (task.state === "done") return { word: t("tasks.done"), tone: "brand" };
  if (task.proposed) return { word: t("tasks.row.proposed"), tone: "violet" };
  if (!agentKeeps(task)) return { word: t("tasks.mark.pending"), tone: "neutral" };
  const rest = restOf(task);
  if (rest === "stopped" || rest === "left") {
    const { ago, day } = sinceDay(task.paused_at ?? task.activity_at);
    return { word: t(`taskPanel.stopped.${ago}`, { day }), tone: "neutral" };
  }
  if (rest === "later" && task.start_at)
    return { word: t("tasks.row.starts", { when: aheadLabel(task.start_at) }), tone: "neutral" };
  if (rest) return { word: t("taskPanel.view.unbegun"), tone: "neutral" };
  if (toApprove(task) && !task.awaits_owner) return { word: t("taskPanel.view.toReview"), tone: "violet" };
  if (task.view === "waiting") return { word: t("tasks.awaitsYou"), tone: "warning" };
  if (task.status === "review") return { word: t("taskPanel.view.review"), tone: "violet" };
  if (activeNow(task)) return { word: t("taskPanel.until", { day: untilDay(task.active_until).day }), tone: "brand" };
  return { word: t("taskPanel.stage.doing"), tone: "info" };
}

/** Whether it is following something until a date (DECISIONS.md#d-335). */
export const activeNow = (task: Task): task is Task & { active_until: string } =>
  task.state === "open" && Boolean(task.active_until) && !task.paused_at && task.status !== "review";

/** Delivered, and the owner is who says it is done. */
export const toApprove = (task: Task): boolean =>
  task.state === "open" && !task.proposed && !task.reviewer && task.status === "review";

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

/** What someone asked the owner on a channel, that nobody took up yet. */
export const askedByPerson = (task: Task): boolean =>
  task.state === "open" &&
  !task.proposed &&
  task.kind === "commitment" &&
  task.owed_by === "owner" &&
  Boolean(task.person_id) &&
  !task.assignee;
