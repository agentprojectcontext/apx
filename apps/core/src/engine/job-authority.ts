import { currentJobTask, jobTaskScope } from "../domain/job-task.ts";
import type { JobRecord } from "../domain/jobs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { systemNote } from "../harness/native.ts";
import { agentTrip, heldNotice, keepWhilePaused, trip } from "./breaker.ts";
import { frameInput } from "./context.ts";
import type { Admit } from "./engine.ts";

/** A result carries the authority of the task cycle and delegated request that started its command. */
function jobMayContinue(store: Store, job: JobRecord): boolean {
  const thread = store.threads.get(job.thread_id);
  if (!thread || store.inputs.pending(thread.id).length) return false;
  const scope = jobTaskScope(store, thread.id);
  if (!scope) return !job.task_binding;
  if (!job.task_binding || !currentJobTask(store, job)) return false;
  const { task, chain } = scope;
  return (
    !task.proposed &&
    !task.awaits_owner &&
    task.status !== "review" &&
    !store.inputs.pending(task.thread_id).length &&
    chain.every((t) => !store.inputs.pending(t.id).length)
  );
}

export function keepJobResult(store: Store, job: JobRecord, output: string, paused = false): void {
  store.tx(() => {
    if (!store.jobs.keepResult(job.id)) return;
    store.modelLog.append(job.thread_id, job.run_id, [
      systemNote(
        `${paused ? "A background command you started ended while agents were paused" : "A background command ended"}. Its result is saved; it does not authorize continuing work while approval, an owner answer, task authority, or a work limit prevents it.\n${frameInput({ kind: "job", job_id: job.id, command: job.title, state: job.state, exit_code: job.exit_code ?? null }, output)}`,
      ),
    ]);
  });
}

/** Applied at wake, queued execution and mid-turn consumption, never just when the result first arrives. */
export function jobDeliveryMayStart(
  store: Store,
  a: Pick<Admit, "thread_id" | "agent_id" | "origin" | "text">,
): boolean {
  if (a.origin.kind !== "job") return true;
  const job = store.jobs.get(a.origin.job_id);
  if (!job || job.thread_id !== a.thread_id || job.agent_id !== a.agent_id) return false;
  if (!jobMayContinue(store, job)) {
    keepJobResult(store, job, a.text);
    return false;
  }
  if (agentTrip(store, job.thread_id, a.agent_id)) {
    keepJobResult(store, job, a.text, true);
    const prior = store.threads.context(job.thread_id).kept;
    if (prior !== a.agent_id) {
      const en = store.settings.get("owner_language") === "en";
      const who = store.agents.get(a.agent_id)?.name ?? (en ? "The agent" : "El agente");
      const notice = heldNotice(
        store,
        job.thread_id,
        who,
        en ? "Background command result" : "Resultado del comando",
        a.agent_id,
      );
      if (notice) store.messages.add({ thread_id: job.thread_id, author: { kind: "system" }, parts: [notice] });
    }
    store.threads.mergeContext(job.thread_id, { kept: a.agent_id });
    return false;
  }
  if (trip(store, job.thread_id)) {
    keepJobResult(store, job, a.text, true);
    keepWhilePaused(store, {
      thread_id: job.thread_id,
      agent_id: a.agent_id,
      who: "A background command",
      note: frameInput(a.origin, a.text),
      run_id: job.run_id,
      noteSaved: true,
    });
    return false;
  }
  return true;
}

export function jobRunMayStart(store: Store, run: RunRecord): boolean {
  if (run.input?.origin.kind !== "job") return true;
  return jobDeliveryMayStart(store, {
    thread_id: run.thread_id,
    agent_id: run.agent_id,
    origin: run.input.origin,
    text: run.input.text,
  });
}
