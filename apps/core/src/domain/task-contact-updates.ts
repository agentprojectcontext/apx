import type { Task } from "@apx/protocol";
import type { Store } from "./store.ts";

/** Only explicitly passed-on requests are shared, not the surrounding private contact conversation. */
export function taskContactUpdates(store: Store, task: Task) {
  if (!task.person_id) return [];
  const events = store.tasks.events(task.id);
  const origin = events.find((e) => e.op === "create");
  const threadId = origin?.data.from_thread;
  const thread = typeof threadId === "string" ? store.threads.get(threadId) : undefined;
  if (!thread || thread.channel?.person_id !== task.person_id || store.threads.context(thread.id).client) return [];
  const seen = new Set<string>();
  return events
    .flatMap((event) => {
      if (
        event.op !== "update" ||
        event.data.from_thread !== thread.id ||
        event.data.description !== undefined ||
        event.data.awaits_owner !== true ||
        typeof event.data.title !== "string"
      )
        return [];
      const run = typeof event.data.from_run === "string" ? store.runs.get(event.data.from_run) : undefined;
      if (!run || run.thread_id !== thread.id || run.agent_id !== event.by) return [];
      // The committed update is visible before its tool step finishes, so an open panel need not wait to reopen.
      return store.runs.steps(run.id).flatMap((step) => {
        if (
          seen.has(`${run.id}:${step.call_id}`) ||
          step.tool !== "pass_request" ||
          (step.state !== "ok" && step.state !== "running") ||
          step.args.task !== task.id ||
          (step.state === "ok" && !step.result?.startsWith(`updated your owner's existing task (${task.id});`)) ||
          typeof step.args.summary !== "string"
        )
          return [];
        seen.add(`${run.id}:${step.call_id}`);
        return [
          {
            at: event.at,
            summary: step.args.summary,
            ...(typeof step.args.when === "string" ? { when: step.args.when } : {}),
            ...(typeof step.args.details === "string" ? { details: step.args.details } : {}),
          },
        ];
      });
    })
    .slice(-20);
}
