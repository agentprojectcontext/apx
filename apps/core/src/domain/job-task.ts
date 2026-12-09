import { sql as raw } from "kysely";
import type { JobRecord, JobTaskBinding } from "./jobs.ts";
import type { RunRecord } from "./runs.ts";
import { qb, type Sql } from "./sql.ts";
import type { Store } from "./store.ts";
import { taskExecutionBoundary } from "./task-input-wait.ts";

export function jobTaskRepo({ one }: Sql) {
  return {
    delegationRequest(thread: string): string | undefined {
      return one(
        qb
          .selectFrom("runs")
          .select("id")
          .where("thread_id", "=", thread)
          .where("parent_run_id", "is not", null)
          .where(raw<boolean>`json_extract(input, '$.origin.kind') = 'agent'`)
          .orderBy(raw<number>`rowid`, "desc")
          .limit(1),
      )?.id;
    },
  };
}

/** Retain the whole caller chain: a helper's chat need not carry its task id. */
export function jobTaskScope(store: Store, threadId: string) {
  const chain = [];
  const seen = new Set<string>();
  let thread = store.threads.get(threadId);
  while (thread && !seen.has(thread.id) && seen.size < 20) {
    seen.add(thread.id);
    chain.push(thread);
    const task = thread.task_id ? store.tasks.get(thread.task_id) : store.tasks.byThread(thread.id);
    if (task) return { task, chain };
    thread = thread.parent_id ? store.threads.get(thread.parent_id) : undefined;
  }
  return undefined;
}

export function captureJobTask(store: Store, thread: string): JobTaskBinding | undefined {
  const scope = jobTaskScope(store, thread);
  if (!scope) return undefined;
  return {
    task: scope.task.id,
    boundary: taskExecutionBoundary(store, scope.task),
    chain: scope.chain.map((t, i) => ({
      thread: t.id,
      agent: t.agent_ids[0],
      project: t.project_id,
      ...(i < scope.chain.length - 1 ? { request: store.jobTasks.delegationRequest(t.id) } : {}),
    })),
  };
}

/** Checks authority, not owner waits: failures must still be reported while an answer is pending. */
export function currentJobTask(
  store: Store,
  job: Pick<JobRecord, "thread_id" | "agent_id" | "task_binding">,
  failedRequest?: string,
) {
  const scope = jobTaskScope(store, job.thread_id);
  if (scope?.task.state !== "open") return undefined;
  const root = scope.chain.at(-1);
  if (
    root?.kind !== "loose" ||
    root.agent_ids[0] !== scope.task.assignee ||
    root.project_id !== scope.task.project_id ||
    scope.chain[0]?.agent_ids[0] !== job.agent_id
  )
    return undefined;
  const binding = job.task_binding;
  if (binding && JSON.stringify(captureJobTask(store, job.thread_id)) !== JSON.stringify(binding)) return undefined;
  for (let i = 0; i < scope.chain.length - 1; i++) {
    const child = scope.chain[i];
    const parent = scope.chain[i + 1];
    if (!child || !parent) return undefined;
    const id = store.jobTasks.delegationRequest(child.id);
    const request = id ? store.runs.get(id) : undefined;
    const origin = request?.input?.origin;
    if (
      !request ||
      request.state === "canceled" ||
      (request.state === "failed" && request.id !== failedRequest) ||
      request.agent_id !== child.agent_ids[0] ||
      origin?.kind !== "agent" ||
      origin.thread_id !== parent.id ||
      origin.id !== parent.agent_ids[0] ||
      request.parent_run_id !== origin.run_id ||
      store.runs.get(origin.run_id)?.state === "canceled"
    )
      return undefined;
  }
  return scope;
}

export function currentTaskRun(store: Store, run: RunRecord) {
  const scope = currentJobTask(store, run, run.id);
  if (!scope) return undefined;
  const request = scope.chain.length > 1 ? store.jobTasks.delegationRequest(run.thread_id) : undefined;
  if (run.input?.origin.kind === "agent" && request && request !== run.id) return undefined;
  if (run.input?.origin.kind === "job") {
    const job = store.jobs.get(run.input.origin.job_id);
    return job && currentJobTask(store, job) ? scope : undefined;
  }
  return scope;
}
