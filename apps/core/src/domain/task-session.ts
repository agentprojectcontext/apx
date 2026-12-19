import type { Part, Task, TaskEvent, TaskEvidence, Thread } from "@apx/protocol";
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
  return close ? deliveryOf(store, close) : undefined;
}

/**
 * What the owner reads as the task's result: its closing delivery, or, while it waits in review, the hand-off that
 * put it there (the turn's last message and its note). Never an earlier round's.
 */
export function taskDelivery(store: Store, task: Task) {
  if (task.state !== "open") return taskResult(store, task);
  if (task.status !== "review") return undefined;
  const last = store.tasks
    .events(task.id)
    .findLast((e) => e.op === "reopen" || (e.op === "move" && typeof e.data.status === "string"));
  return last?.op === "move" && last.data.status === "review" ? deliveryOf(store, last) : undefined;
}

function deliveryOf(store: Store, event: TaskEvent) {
  const run = typeof event.data.from_run === "string" ? store.runs.get(event.data.from_run) : undefined;
  const valid = run?.state === "completed" && run.agent_id === event.by;
  const message = valid && run.message_id ? store.messages.get(run.message_id) : undefined;
  const text = message?.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n\n")
    .trim();
  const note = typeof event.data.note === "string" ? event.data.note.trim() : "";
  if (!text && !note) return undefined;
  return {
    text: text || note,
    at: event.at,
    // The note says what was checked; shown apart only when the message does not already say it.
    ...(text && note && !text.includes(note) ? { verified: note } : {}),
    evidence: message ? evidenceOf(message.parts) : [],
    ...(message ? { thread_id: message.thread_id, message_id: message.id } : {}),
  };
}

/** What the delivering message carried besides its words: pictures, files and the changes it left. */
function evidenceOf(parts: Part[]): TaskEvidence[] {
  return parts.flatMap((p): TaskEvidence[] => {
    if ("removed_at" in p && p.removed_at) return [];
    if (p.type === "image" && p.media_id) return [{ kind: "image", name: p.alt || "", media_id: p.media_id }];
    if (p.type === "file")
      return [{ kind: p.mime.startsWith("video/") ? "video" : "file", name: p.name, media_id: p.media_id }];
    if (p.type === "changes" && !p.scratch && p.files.length)
      return [{ kind: "changes", name: p.cwd, files: p.files.length + (p.more ?? 0) }];
    return [];
  });
}
