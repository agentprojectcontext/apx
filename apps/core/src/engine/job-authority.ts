import type { JobRecord } from "../domain/jobs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { systemNote } from "../harness/native.ts";
import { frameInput } from "./context.ts";

/** A command finishing is a result, not permission to resume a task whose authority or waits changed. */
export function jobMayContinue(store: Store, job: JobRecord): boolean {
  const thread = store.threads.get(job.thread_id);
  if (!thread) return false;
  if (store.inputs.pending(thread.id).length) return false;
  if (!thread.task_id) return true;
  const task = store.tasks.get(thread.task_id);
  return Boolean(
    task &&
      task.state === "open" &&
      !task.proposed &&
      !task.awaits_owner &&
      task.status !== "review" &&
      task.assignee === job.agent_id &&
      thread.agent_ids[0] === job.agent_id &&
      thread.project_id === task.project_id &&
      !store.inputs.pending(task.thread_id).length,
  );
}

export function keepJobResult(store: Store, job: JobRecord, output: string): void {
  store.modelLog.append(job.thread_id, job.run_id, [
    systemNote(
      `A background command ended. Its result is saved; it does not authorize continuing work while approval, an owner answer, or task authority is missing.\n${frameInput({ kind: "job", job_id: job.id, command: job.title, state: job.state, exit_code: job.exit_code ?? null }, output)}`,
    ),
  ]);
}

/** Recheck after queueing: a result may wait behind another turn while the owner changes the task. */
export function jobRunMayStart(store: Store, run: RunRecord): boolean {
  const origin = run.input?.origin;
  if (origin?.kind !== "job") return true;
  const job = store.jobs.get(origin.job_id);
  if (job && job.thread_id === run.thread_id && job.agent_id === run.agent_id && jobMayContinue(store, job))
    return true;
  if (job && job.thread_id === run.thread_id && job.agent_id === run.agent_id)
    keepJobResult(store, job, run.input?.text ?? "");
  return false;
}
