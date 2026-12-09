import type { Task } from "@apx/protocol";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { actionsOf, failedSteps } from "./delegation.ts";
import { outcomeOf } from "./run-outcome.ts";

/** Earlier consultation cards retain the outcome and evidence of their own turn. */
export function responseMetadata(store: Store, task: Task, run: RunRecord, answered: boolean) {
  const outcome = outcomeOf(run, answered, actionsOf(store, run));
  const issue =
    outcome.level === "warn" && (outcome.issue === "no_answer" || outcome.issue === "actions_failed")
      ? outcome.issue
      : undefined;
  const failed = issue === "actions_failed" ? failedSteps(store, run) : [];
  return {
    thread_id: run.thread_id,
    run_id: run.id,
    task_id: task.id,
    title: task.title,
    state: run.state,
    ...(run.end_reason ? { end_reason: run.end_reason } : {}),
    ...(issue ? { issue } : {}),
    ...(failed.length ? { failed } : {}),
    ...(store.threads.get(run.thread_id)?.project_id
      ? { project_id: store.threads.get(run.thread_id)?.project_id }
      : {}),
  };
}
