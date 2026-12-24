import type { Key } from "../i18n/index.ts";
import type { ColorKey } from "../ui/theme.ts";
import type { Task } from "./useWorkspace";

/** Where a task or a routine stands, as the panel's Inbox shows it: what its runs did, or the task's place. */
export function rowState(
  kind: "task" | "routine",
  at: { task?: Task | undefined; busy: boolean; waiting: boolean; failed: boolean },
): { label: Key; color: ColorKey } {
  if (kind === "routine") {
    if (at.busy) return { label: "stateRunning", color: "info" };
    return at.failed ? { label: "inboxFailed", color: "danger" } : { label: "stateDone", color: "brand" };
  }
  if (at.task?.state === "dropped")
    return { label: at.task.outcome === "expired" ? "tkOutcomeExpired" : "stateDropped", color: "danger" };
  if (at.task && at.task.state !== "open") return { label: "stateDone", color: "brand" };
  if (at.waiting || at.task?.awaits_owner) return { label: "waitsForYou", color: "warning" };
  if (at.busy || at.task?.status === "doing") return { label: "stateRunning", color: "info" };
  if (at.failed) return { label: "inboxFailed", color: "danger" };
  return { label: "statePending", color: "fgSubtle" };
}
