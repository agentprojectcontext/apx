import type { Task, TaskWaiting, Thread } from "@apx/protocol";
import { takesWords } from "@apx/protocol/task-talk";
import type { InputRecord } from "./inputs.ts";
import { runsOnComputer } from "./runs.ts";
import type { Store } from "./store.ts";
import { primaryTaskSession } from "./task-session.ts";
import type { ThreadContext } from "./threads.ts";

type WorkRef = Pick<InputRecord, "thread_id" | "agent_id" | "run_id">;

function taskOf(store: Store, input: WorkRef): Task | undefined {
  const thread = store.threads.get(input.thread_id);
  const task = thread?.task_id ? store.tasks.get(thread.task_id) : undefined;
  const context = store.threads.context(input.thread_id);
  const run = store.runs.get(input.run_id);
  const origin = run?.input?.origin;
  if (
    task?.state !== "open" ||
    task.proposed ||
    !origin ||
    run?.agent_id !== input.agent_id ||
    run.thread_id !== input.thread_id ||
    !runsOnComputer(origin) ||
    task.assignee !== input.agent_id ||
    thread?.kind !== "loose" ||
    thread.agent_ids[0] !== input.agent_id ||
    thread.project_id !== task.project_id ||
    context.client ||
    context.room ||
    context.consult
  )
    return undefined;
  return task;
}

export function taskExecutionBoundary(store: Store, task: Task): string {
  const events = store.tasks.events(task.id);
  const assignment = events.findLast((event) => typeof event.data.assignment_id === "string");
  const cycle = events.filter((event) => typeof event.data.state === "string").length;
  return `${assignment?.data.assignment_id ?? ""}:${cycle}`;
}

export function taskInputBoundary(store: Store, work: WorkRef): string | undefined {
  const task = taskOf(store, work);
  return task ? `${task.id}:${taskExecutionBoundary(store, task)}` : undefined;
}

export function taskInputIsCurrent(store: Store, input: InputRecord): boolean {
  const binding = store.threads.context(input.thread_id).task_inputs?.[input.id];
  if (!binding) return true;
  const task = taskOf(store, input);
  return Boolean(task && task.id === binding.task && taskExecutionBoundary(store, task) === binding.assignment);
}

function waitOf(store: Store, task: Task): NonNullable<ThreadContext["task_input_wait"]> {
  const prior = store.threads.context(task.thread_id).task_input_wait;
  const assignment = taskExecutionBoundary(store, task);
  return prior?.assignment === assignment && prior ? prior : { inputs: [], manual: task.awaits_owner, assignment };
}

/** Bind the answer to this assignment; only a blocking card makes the task wait. */
export function bindTaskInput(store: Store, input: InputRecord): void {
  const task = taskOf(store, input);
  if (!task) return;
  const bindings = store.threads.context(input.thread_id).task_inputs ?? {};
  store.threads.mergeContext(input.thread_id, {
    task_inputs: { ...bindings, [input.id]: { task: task.id, assignment: taskExecutionBoundary(store, task) } },
  });
  if (input.nonblocking) return;
  const prior = waitOf(store, task);
  const inputs = [...new Set([...prior.inputs, input.id])];
  store.threads.mergeContext(task.thread_id, { task_input_wait: { ...prior, inputs } });
  if (!task.awaits_owner) store.tasks.change(task.id, { awaits_owner: true }, "system");
}

/** The response removes only its own wait; it cannot settle a separate blocker or finish a task. */
export function settleTaskInput(store: Store, input: InputRecord): void {
  if (input.state === "pending") return;
  const current = taskInputIsCurrent(store, input);
  const thread = store.threads.get(input.thread_id);
  const task = thread?.task_id ? store.tasks.get(thread.task_id) : undefined;
  if (!task) return;
  const prior = store.threads.context(task.thread_id).task_input_wait;
  if (!prior?.inputs.includes(input.id)) return;
  const inputs = prior.inputs.filter((id) => id !== input.id);
  const eligible = taskOf(store, input);
  const sameAssignment = prior.assignment === taskExecutionBoundary(store, task);
  const manual = prior.manual || !eligible || !sameAssignment || !current;
  store.threads.mergeContext(task.thread_id, { task_input_wait: { ...prior, inputs, manual } });
  if (eligible && !inputs.length && !manual && !prior.comment && task.awaits_owner)
    store.tasks.change(task.id, { awaits_owner: false }, "system");
}

/** Remove the durable answer outbox entry only after delivery or cancellation. */
export function finishTaskInput(store: Store, input: InputRecord): void {
  const bindings = { ...store.threads.context(input.thread_id).task_inputs };
  if (!bindings[input.id]) return;
  delete bindings[input.id];
  store.threads.mergeContext(input.thread_id, { task_inputs: bindings });
}

/** The cards the task's work is stopped on now, oldest first. */
const cardsOf = (store: Store, task: Task, ids: string[]): InputRecord[] =>
  ids.flatMap((id) => {
    const input = store.inputs.get(id);
    const current =
      input?.state === "pending" && taskOf(store, input)?.id === task.id && taskInputIsCurrent(store, input);
    return current ? [input] : [];
  });

/**
 * What the task waits on the owner for: each card its work is stopped on, and the words of a hold set by hand. A
 * question takes any words of theirs; an approval or a sign-in only its own card (DECISIONS.md#d-326).
 */
export function taskWaiting(store: Store, task: Task): TaskWaiting[] {
  if (task.state !== "open" || !task.awaits_owner) return [];
  const cards = cardsOf(store, task, store.threads.context(task.thread_id).task_input_wait?.inputs ?? []);
  const open = cards
    .filter((c) => store.inputs.status(c) === "pending")
    .map((c) => ({
      kind: c.kind === "question" && !c.tool ? ("question" as const) : ("card" as const),
      text: c.prompt,
      at: c.created_at,
      input: c.id,
      thread: c.thread_id,
      agent: c.agent_id,
      ...(c.options?.length ? { options: c.options } : {}),
    }));
  // A hold set by hand is a wait of its own: answering the card does not end it.
  if (cards.length && !waitOf(store, task).manual) return open;
  const hold = store.tasks.events(task.id).findLast((e) => e.data.awaits_owner !== undefined);
  const note = hold?.data.awaits_owner === true && typeof hold.data.note === "string" ? hold.data.note.trim() : "";
  return [...open, { kind: "hold", text: note, at: hold?.at ?? task.created_at }];
}

/**
 * The same, as the task's page shows it. A hold may come from a chat that is not the task's (a routine's run): the owner
 * gets that chat, and the cards its turn left open there, to settle them from the task (DECISIONS.md#d-345).
 */
export function taskWaitingShown(store: Store, task: Task, sessions: { id: string }[], owner: boolean): TaskWaiting[] {
  const own = taskWaiting(store, task).filter(
    ({ input }) => !input || sessions.some((s) => s.id === store.inputs.get(input)?.thread_id),
  );
  if (!owner || !own.some((w) => w.kind === "hold")) return own;
  const hold = store.tasks.events(task.id).findLast((e) => e.data.awaits_owner !== undefined);
  const { from_thread, from_run } = hold?.data ?? {};
  const from = typeof from_thread === "string" ? store.threads.get(from_thread) : undefined;
  // A contact's chat asked for the task: there the owner would answer that person, not the agent.
  // One of the task's own chats is what waits: the owner answers its agent there (DECISIONS.md#d-348).
  const chat = holdChat(store, task);
  if (chat && sessions.some((s) => s.id === chat.id))
    return own.map((w) => (w.kind === "hold" ? { ...w, thread: chat.id, agent: chat.agent_ids[0] } : w));
  if (!from || from.task_id || from.channel || from.id === task.thread_id) return own;
  const cards = store.inputs
    .pending(from.id)
    .filter((c) => c.run_id === from_run)
    .map((c) => ({ kind: "card" as const, text: c.prompt, at: c.created_at, input: c.id, thread: c.thread_id }));
  return [...cards, ...own.map((w) => (w.kind === "hold" ? { ...w, thread: from.id } : w))];
}

/** The task's own chat a hold set by hand was left from, or whose work stopped by itself; none when set elsewhere. */
function holdChat(store: Store, task: Task) {
  const hold = store.tasks.events(task.id).findLast((e) => e.data.awaits_owner !== undefined);
  if (hold?.data.awaits_owner !== true) return undefined;
  const from = typeof hold.data.from_thread === "string" ? store.threads.get(hold.data.from_thread) : undefined;
  if (from) return from.task_id === task.id && !from.channel && !from.engine ? from : undefined;
  return hold.by === "system" ? primaryTaskSession(store, task) : undefined;
}

/** The chat where the owner answers what the task waits on them for, when an agent at work on it is who waits. */
export function answerChat(store: Store, task: Task) {
  const [first] = taskWaiting(store, task);
  if (!first) return undefined;
  return first.thread ? store.threads.get(first.thread) : holdChat(store, task);
}

/**
 * The owner writes to who works a task in its own chat while the work goes on, or where it waits for them; stopped,
 * delivered, for later or ended it is to look at (DECISIONS.md#d-348). The task whose work it is, else undefined.
 */
export function ownerTalksTo(store: Store, thread: Thread, now = new Date()): Task | undefined {
  const task = thread.task_id ? store.tasks.get(thread.task_id) : undefined;
  if (!task || !takesWords(task, now)) return undefined;
  const there = [primaryTaskSession(store, task)?.id, answerChat(store, task)?.id].includes(thread.id);
  return there && !thread.engine && !thread.parent_id && !thread.archived ? task : undefined;
}

/** The owner wrote in the chat a hold was left from: that is its answer. A card is still answered on the card. */
export function answeredInChat(store: Store, threadId: string): string | undefined {
  const id = store.threads.get(threadId)?.task_id;
  const task = id ? store.tasks.get(id) : undefined;
  if (task?.state !== "open" || !task.awaits_owner || holdChat(store, task)?.id !== threadId) return undefined;
  if (manualTaskWait(store, task, false)) return undefined;
  store.tasks.change(task.id, { awaits_owner: false }, "owner");
  return task.id;
}

/** Manual task edits cannot accidentally erase another outstanding native question. */
export function manualTaskWait(store: Store, task: Task, manual: boolean): boolean {
  const prior = waitOf(store, task);
  const inputs = cardsOf(store, task, prior.inputs).map((input) => input.id);
  const comment = manual ? prior.comment : false;
  store.threads.mergeContext(task.thread_id, { task_input_wait: { ...prior, inputs, manual, comment } });
  return manual || inputs.length > 0 || Boolean(comment);
}

/** A main-session reply acknowledges an earlier comment question without dismissing cards or manual holds. */
export function acknowledgeTaskComment(store: Store, threadId: string): string | undefined {
  const thread = store.threads.get(threadId);
  const task = thread?.task_id && store.tasks.get(thread.task_id);
  if (
    !task ||
    task.state !== "open" ||
    primaryTaskSession(store, task)?.id !== threadId ||
    !store.threads.context(task.thread_id).task_input_wait?.comment ||
    store.threads.context(threadId).client
  )
    return;
  const awaits_owner = commentTaskWait(store, task, false);
  if (awaits_owner !== task.awaits_owner) store.tasks.change(task.id, { awaits_owner }, "owner");
  return awaits_owner ? undefined : task.id;
}

/** A reply to a task's mention acknowledges that question, not an unrelated manual hold. */
export function commentTaskWait(store: Store, task: Task, comment: boolean): boolean {
  const prior = waitOf(store, task);
  store.threads.mergeContext(task.thread_id, { task_input_wait: { ...prior, comment } });
  return prior.manual || prior.inputs.length > 0 || comment;
}
