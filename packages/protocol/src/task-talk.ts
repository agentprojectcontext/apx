import type { Task } from "./office.ts";

/**
 * Whether a task is going on, so the owner may write to who works it, in its own chat: the core has the last word
 * (DECISIONS.md#d-348). Stopped, delivered, for later or ended, its work is only to look at.
 */
export const takesWords = (
  task: Pick<Task, "state" | "proposed" | "paused_at" | "status" | "start_at">,
  now = new Date(),
): boolean =>
  task.state === "open" &&
  !task.proposed &&
  !task.paused_at &&
  task.status !== "review" &&
  !(task.start_at && task.start_at > now.toISOString());
