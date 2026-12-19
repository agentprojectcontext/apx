import { type Autonomy, DEFAULT_AUTONOMY, type ModelChoice, type Task, type Thread } from "@apx/protocol";
import type { Store } from "./store.ts";
import { modeWithin, type ThreadContext, writeOfMode } from "./threads.ts";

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

const choiceOf = (store: Store, threadId: string) => {
  const id = store.threads.get(threadId)?.task_id;
  return id ? store.tasks.choice(id) : undefined;
};

/** The model a chat's turns run on when it says: its composer's pick, else the owner's for the task it works on. */
export const chatChoice = (store: Store, threadId: string): ModelChoice | undefined =>
  store.threads.context(threadId).model_choice ?? choiceOf(store, threadId)?.model_choice;

/**
 * The mode the owner picked for the task a chat works on, capped now by what its project allows for writes, as a
 * session is (DECISIONS.md#d-322, DECISIONS.md#d-126). `open`: whether the task is still open, where a looser pick
 * holds; once closed only a stricter one does (engine/permissions.ts).
 */
export function taskMode(store: Store, threadId: string): { mode: Autonomy; open: boolean } | undefined {
  const task = choiceOf(store, threadId);
  return task?.mode ? { mode: modeInProject(store, task.mode, task.project_id), open: task.open } : undefined;
}

/** A mode no looser for writes than the project allows now; outside a project, as it is. */
export function modeInProject(store: Store, mode: Autonomy, projectId: string | undefined): Autonomy {
  const project = projectId ? store.projects.get(projectId) : undefined;
  return project ? modeWithin(mode, writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY)) : mode;
}
