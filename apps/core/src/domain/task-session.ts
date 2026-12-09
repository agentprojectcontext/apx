import type { Task, Thread } from "@apx/protocol";
import type { Store } from "./store.ts";
import type { ThreadContext } from "./threads.ts";

type TaskSessionContext = ThreadContext & { task_session?: string };

export function designateTaskSession(store: Store, task: Task, thread: string): void {
  const context: TaskSessionContext = { ...store.threads.context(task.thread_id), task_session: thread };
  store.threads.setContext(task.thread_id, context);
}

/** The current assignee's existing session, never a helper's or a historical assignee's. */
export function primaryTaskSession(store: Store, task: Task) {
  const context: TaskSessionContext = store.threads.context(task.thread_id);
  const designated = context.task_session && store.threads.get(context.task_session);
  const valid = (t: Thread) =>
    t.task_id === task.id && t.kind === "loose" && !t.engine && t.agent_ids[0] === task.assignee;
  if (designated && valid(designated)) return designated;
  return store.threads.byTask(task.id).findLast(valid);
}

/** A delivery stays attached to its closing turn, not to later conversation in that session. */
export function taskResult(store: Store, task: Task) {
  if (task.state === "open") return undefined;
  const close = store.tasks.events(task.id).findLast((e) => e.op === "done" || e.op === "drop");
  if (!close) return undefined;
  const run = typeof close.data.from_run === "string" ? store.runs.get(close.data.from_run) : undefined;
  const valid = run?.state === "completed" && run.agent_id === close.by;
  const message = valid && run.message_id ? store.messages.get(run.message_id) : undefined;
  const text = message?.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n\n")
    .trim();
  const note = typeof close.data.note === "string" ? close.data.note : "";
  return text || note
    ? {
        text: text || note,
        ...(message ? { thread_id: message.thread_id, message_id: message.id } : {}),
      }
    : undefined;
}
