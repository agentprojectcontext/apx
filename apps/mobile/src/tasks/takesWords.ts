import type { Task } from "../hooks/useWorkspace";

/** Whether a task goes on, so the owner may write to who works it in its own chat; the core has the last word. */
export const takesWords = (task: Task, now = new Date()): boolean =>
  task.state === "open" &&
  !task.proposed &&
  !task.paused_at &&
  task.status !== "review" &&
  !(task.start_at && task.start_at > now.toISOString());
