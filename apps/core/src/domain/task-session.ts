import {
  type Autonomy,
  DEFAULT_AUTONOMY,
  type ModelChoice,
  type Part,
  type Task,
  type TaskEvent,
  type TaskEvidence,
  type Thread,
} from "@apx/protocol";
import type { Store } from "./store.ts";
import { columnsOf } from "./tasks.ts";
import { modeWithin, type ThreadContext, writeOfMode } from "./threads.ts";

type TaskSessionContext = ThreadContext & { task_session?: string };

export function designateTaskSession(store: Store, task: Task, thread: string): void {
  const context: TaskSessionContext = { ...store.threads.context(task.thread_id), task_session: thread };
  store.threads.setContext(task.thread_id, context);
}

/** Open work nobody has begun, or that was left in a column before the one it is worked in. */
export function beforeDoing(store: Store, task: Task): boolean {
  const columns = columnsOf(store).map((c) => c.id);
  return task.state === "open" && columns.indexOf(task.status) < columns.indexOf("doing");
}

/**
 * The owner has its agent work on it now, whatever it was: left for later, for a date, or delivered
 * (DECISIONS.md#d-355). Stopped, letting it go on is the caller's.
 */
export function toWork(store: Store, task: Task, by: string, from?: { thread: string; run: string }): Task {
  if (task.state !== "open" || task.proposed) return task;
  const moves = task.status === "review" || beforeDoing(store, task);
  if (!moves && !task.start_at) return task;
  const change = { ...(moves ? { status: "doing" } : {}), ...(task.start_at ? { start_at: null } : {}) };
  return store.tasks.change(task.id, change, by, undefined, from) ?? task;
}

/** The current assignee's existing session, never a helper's or a historical assignee's. */
export function primaryTaskSession(store: Store, task: Task) {
  const context: TaskSessionContext = store.threads.context(task.thread_id);
  const designated = context.task_session && store.threads.get(context.task_session);
  const valid = (t: Thread) =>
    t.task_id === task.id &&
    t.kind === "loose" &&
    !t.engine &&
    t.agent_ids[0] === task.assignee &&
    // Each hat works a task in a session of its own, as each agent did.
    store.threads.context(t.id).hat === task.hat;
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

/** The hat a chat's work is done with: its own, else its task's; none once it was taken off here (DECISIONS.md#d-322). */
export function workHat(store: Store, threadId: string): string | undefined {
  const { hat, hat_off } = store.threads.context(threadId);
  const task = hat || hat_off ? undefined : store.threads.get(threadId)?.task_id;
  return hat ?? (task ? store.tasks.get(task)?.hat : undefined);
}

export function sessionMode(store: Store, threadId: string, agent: string): Autonomy | undefined {
  const choice = store.threads.context(threadId).session_mode;
  if (!choice || choice.agent !== agent) return undefined;
  const thread = store.threads.get(threadId);
  if (!thread || thread.agent_ids[0] !== agent) return undefined;
  const capped = modeInProject(store, choice.mode, thread.project_id);
  return thread.write ? modeWithin(capped, thread.write) : capped;
}

/** A mode no looser for writes than the project allows now; outside a project, as it is. */
export function modeInProject(store: Store, mode: Autonomy, projectId: string | undefined): Autonomy {
  const project = projectId ? store.projects.get(projectId) : undefined;
  return project ? modeWithin(mode, writeOfMode(project.autonomy ?? DEFAULT_AUTONOMY)) : mode;
}
