import type { Result, Task } from "@apx/protocol";
import type { Store } from "./store.ts";

export type TaskContactUpdate = Result<"tasks.get">["contact_updates"][number];

/** Capture only the exact contact handoff being committed, never the surrounding private conversation. */
export function contactUpdateOf(
  store: Store,
  task: Task,
  caller: { id: string; thread_id: string; run_id: string; call_id?: string },
  change: { title?: string; description?: string; awaits_owner?: boolean },
): Omit<TaskContactUpdate, "at"> | undefined {
  if (
    !task.person_id ||
    !caller.call_id ||
    change.description !== undefined ||
    !change.title ||
    change.awaits_owner !== true
  )
    return undefined;
  const origin = store.tasks.events(task.id).find((event) => event.op === "create");
  if (origin?.data.from_thread !== caller.thread_id) return undefined;
  const thread = store.threads.get(caller.thread_id);
  const run = store.runs.get(caller.run_id);
  if (
    thread?.channel?.person_id !== task.person_id ||
    store.threads.context(caller.thread_id).client ||
    run?.thread_id !== caller.thread_id ||
    run.agent_id !== caller.id
  )
    return undefined;
  const step = store.runs.steps(caller.run_id).find((step) => step.call_id === caller.call_id);
  if (
    step?.tool !== "pass_request" ||
    step.state !== "running" ||
    step.args.task !== task.id ||
    typeof step.args.summary !== "string"
  )
    return undefined;
  return {
    summary: step.args.summary,
    ...(typeof step.args.when === "string" ? { when: step.args.when } : {}),
    ...(typeof step.args.details === "string" ? { details: step.args.details } : {}),
  };
}

/** The event owns its snapshot even when the source contact chat is later removed. */
export function taskContactUpdates(store: Store, task: Task): TaskContactUpdate[] {
  return store.tasks
    .events(task.id)
    .flatMap((event) => {
      const update = event.data.contact_update;
      if (
        event.op !== "update" ||
        !update ||
        typeof update !== "object" ||
        !("summary" in update) ||
        typeof update.summary !== "string"
      )
        return [];
      return [
        {
          at: event.at,
          summary: update.summary,
          ...("when" in update && typeof update.when === "string" ? { when: update.when } : {}),
          ...("details" in update && typeof update.details === "string" ? { details: update.details } : {}),
        },
      ];
    })
    .slice(-20);
}
