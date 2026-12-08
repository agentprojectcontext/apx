import { noticeText } from "@apx/protocol";
import type { JobRecord } from "../domain/jobs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { previewOf } from "../domain/threads.ts";
import { audienceOf } from "./audience.ts";

/** A failed task turn is told even when another result is pending or a provider's global notice was already sent. */
export function noticeTaskFailure(store: Store, run: RunRecord): boolean {
  if (run.state !== "failed") return false;
  const thread = store.threads.get(run.thread_id);
  const task = thread?.task_id ? store.tasks.get(thread.task_id) : undefined;
  if (!thread || !task || task.state !== "open" || task.assignee !== run.agent_id) return false;
  if (audienceOf(store, thread).kind !== "owner") return false;
  const notice = run.message_id
    ? store.messages.get(run.message_id)?.parts.findLast((p) => p.type === "notice" && p.level === "error")
    : undefined;
  const lang = store.settings.get("owner_language") === "en" ? "en" : "es";
  store.notifications.resolve("run", thread.id);
  store.notifications.add({
    kind: "run",
    level: "error",
    title: task.title,
    body: previewOf(notice?.type === "notice" ? noticeText(notice, lang) : (run.error ?? "")),
    thread_id: thread.id,
    ref: `work:${task.id}`,
  });
  return true;
}

/** The command's failure must not depend on the model being available to read its result. */
export function noticeTaskJobFailure(store: Store, job: JobRecord): void {
  if (!job.background || (job.state !== "failed" && job.state !== "canceled")) return;
  const thread = store.threads.get(job.thread_id);
  const task = thread?.task_id ? store.tasks.get(thread.task_id) : undefined;
  if (!thread || !task || task.state !== "open" || task.assignee !== job.agent_id) return;
  if (audienceOf(store, thread).kind !== "owner") return;
  const en = store.settings.get("owner_language") === "en";
  const body =
    job.state === "canceled"
      ? en
        ? "Background work was interrupted. Open the task to see what happened."
        : "El trabajo en segundo plano se interrumpió. Abrí la tarea para ver qué pasó."
      : en
        ? "Background work failed. Open the task to see what happened."
        : "Falló el trabajo en segundo plano. Abrí la tarea para ver qué pasó.";
  store.notifications.resolve("run", thread.id);
  store.notifications.add({
    kind: "run",
    level: "error",
    title: task.title,
    body,
    thread_id: thread.id,
    ref: `work:${task.id}`,
  });
}
