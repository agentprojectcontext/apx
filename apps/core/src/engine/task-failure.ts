import { currentJobTask, currentTaskRun } from "../domain/job-task.ts";
import type { JobRecord } from "../domain/jobs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { audienceOf } from "./audience.ts";

/** Detailed errors stay in the turn: notification bodies can also leave the device through push. */
export function noticeTaskFailure(store: Store, run: RunRecord): boolean {
  if (run.state !== "failed") return false;
  const scope = currentTaskRun(store, run);
  const thread = scope?.chain.at(-1);
  if (!scope || !thread || audienceOf(store, thread).kind !== "owner") return false;
  // A look that fails again: told the first time, and its task tries later by itself (engine/task-active.ts).
  const origin = run.input?.origin;
  if (origin?.kind === "task_continue" && origin.look && store.threads.context(scope.task.thread_id).look_fails)
    return true;
  const en = store.settings.get("owner_language") === "en";
  store.notifications.resolve("run", run.thread_id);
  store.notifications.resolve("run", thread.id);
  store.notifications.add({
    kind: "run",
    level: "error",
    title: scope.task.title,
    body: en
      ? "Work stopped before the task could be finished. Open the task to see what happened."
      : "El trabajo se detuvo antes de terminar la tarea. Abrí la tarea para ver qué pasó.",
    thread_id: thread.id,
    ref: `work:${scope.task.id}`,
  });
  return true;
}

/** The command's failure must not depend on the model being available to read its result. */
export function noticeTaskJobFailure(store: Store, job: JobRecord): void {
  if (!job.background || (job.state !== "failed" && job.state !== "canceled")) return;
  const scope = currentJobTask(store, job);
  const thread = scope?.chain.at(-1);
  if (!scope || !thread || audienceOf(store, thread).kind !== "owner") return;
  const en = store.settings.get("owner_language") === "en";
  const body =
    job.state === "canceled"
      ? en
        ? "Background work was interrupted. Open the task to see what happened."
        : "El trabajo en segundo plano se interrumpió. Abrí la tarea para ver qué pasó."
      : en
        ? "Background work failed. Open the task to see what happened."
        : "Falló el trabajo en segundo plano. Abrí la tarea para ver qué pasó.";
  store.notifications.resolve("run", job.thread_id);
  store.notifications.resolve("run", thread.id);
  store.notifications.add({
    kind: "run",
    level: "error",
    title: scope.task.title,
    body,
    thread_id: thread.id,
    ref: `work:${scope.task.id}`,
  });
}
