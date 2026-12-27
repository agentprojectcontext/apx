import type { Task } from "@apx/protocol";
import { aheadLabel, sinceDay, untilDay } from "../common/format.ts";
import type { MessageKey, T } from "../i18n/index.ts";
import { type StandName, standsAs } from "./taskStands.ts";

const WORD: Record<Exclude<StandName, "stopped" | "later" | "until">, MessageKey> = {
  expired: "tasks.outcome.expired",
  dropped: "tasks.dropped",
  done: "tasks.done",
  proposed: "tasks.row.proposed",
  pending: "tasks.mark.pending",
  unbegun: "taskPanel.view.unbegun",
  toReview: "taskPanel.view.toReview",
  waiting: "tasks.awaitsYou",
  review: "taskPanel.view.review",
  doing: "taskPanel.stage.doing",
};

/** How a task stands, in words, with the color they carry. */
export function stateOf(task: Task, t: T): { word: string; tone: ReturnType<typeof standsAs>["tone"] } {
  const { stand, tone } = standsAs(task);
  if (stand === "stopped") {
    const { ago, day } = sinceDay(task.paused_at ?? task.activity_at);
    return { word: t(`taskPanel.stopped.${ago}`, { day }), tone };
  }
  if (stand === "later") return { word: t("tasks.row.starts", { when: aheadLabel(task.start_at ?? "") }), tone };
  if (stand === "until") return { word: t("taskPanel.until", { day: untilDay(task.active_until ?? "").day }), tone };
  return { word: t(WORD[stand]), tone };
}
