import type { Task } from "@apx/protocol";
import { aheadLabel } from "../common/format.ts";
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
  return undefined;
}
