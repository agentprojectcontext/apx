// A task that follows something for days (DECISIONS.md#d-335): its agent says when to look again and APX brings it back
// then, in a chat of that day. On its last day it is asked for the summary that closes it; if it gives none, APX closes.
import type { Task, Thread } from "@apx/protocol";
import { ownerIdentity, ownerTimeZone } from "../domain/owner.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { primaryTaskSession } from "../domain/task-session.ts";
import { settleTaskOffers } from "../domain/work-offers.ts";
import { agentTrip, trip } from "./breaker.ts";
import type { AdmitFn } from "./engine.ts";
import { awaiting } from "./task-continue.ts";
import { openStage, staysPut } from "./task-next-stage.ts";
import { reportClose } from "./task-report.ts";
import { lastTurn } from "./task-stall.ts";

const MIN = 60_000;
export const ACTIVE_CHECK_EVERY_MS = MIN;
/** When its agent did not say: a day later, or an hour after a turn that failed. */
const DEFAULT_LOOK_MS = 24 * 60 * MIN;
const RETRY_MS = 60 * MIN;
/** What its last day leaves for an answer or a helper still out. */
const GRACE_MS = 6 * 60 * MIN;
/** Active tasks one check brings back: a computer that slept for days does not start them all at once. */
const AT_ONCE = 3;

/** The day a look belongs to, as the owner reads a date. */
const dayOf = (store: Store, at: Date): string =>
  new Intl.DateTimeFormat(ownerIdentity(store).language === "en" ? "en" : "es", {
    day: "numeric",
    month: "short",
    timeZone: ownerTimeZone(store),
  }).format(at);

/** Starts another look: in the chat of that day, or in the one its work cannot leave. */
function look(
  store: Store,
  admit: AdmitFn,
  o: { task: Task; thread: Thread; last: RunRecord; at: Date; kind: "again" | "last" },
): void {
  const { task, thread, last, at, kind } = o;
  const title = dayOf(store, at);
  store.tx(() => {
    if (kind === "last") store.threads.mergeContext(task.thread_id, { last_look: task.active_until });
    store.tasks.change(task.id, { look_at: null }, "system");
    const here = dayOf(store, new Date(thread.created_at)) === title || staysPut(store, thread.id);
    admit({
      thread_id: here ? thread.id : openStage(store, task, thread, last, { title }).id,
      agent_id: last.agent_id,
      trigger: "system",
      origin: {
        kind: "task_continue",
        from_run: last.id,
        task_id: task.id,
        title: task.title.slice(0, 120),
        part: 1,
        stage: title,
        look: kind,
      },
      text: `${task.title}: ${title}`,
      reply_to: last.input?.reply_to,
    });
  });
}

/** Its last day went by and its agent did not close it: it ends anyway, with where it stood, in its agent's name. */
function closeEnded(store: Store, admit: AdmitFn, task: Task, last: RunRecord): void {
  const from = { thread: last.thread_id, run: last.id };
  const closed = store.tasks.change(
    task.id,
    { state: "done", awaits_owner: false },
    last.agent_id,
    task.summary || endedWords(store),
    from,
  );
  if (!closed) return;
  settleTaskOffers(store, closed);
  reportClose(store, admit, task.id);
}

const endedWords = (store: Store) =>
  ownerIdentity(store).language === "en" ? "Its last day came." : "Llegó su último día.";

/** Brings back the active tasks whose time to look came, and ends those whose last day came; how many it moved. */
export function tickActive(store: Store, admit: AdmitFn, now: Date): number {
  let moved = 0;
  for (const id of store.taskLanes.active()) {
    if (moved >= AT_ONCE) break;
    const task = store.tasks.get(id);
    const thread = task && primaryTaskSession(store, task);
    // Not begun yet: the office's pickup starts it.
    if (!task || !thread) continue;
    if (step(store, admit, { ...task, active_until: task.active_until ?? "" }, thread, now)) moved++;
  }
  return moved;
}

/** One task's turn of the clock; whether it moved. */
function step(store: Store, admit: AdmitFn, task: Task & { active_until: string }, thread: Thread, now: Date): boolean {
  const chats = [task.thread_id, ...store.threads.byTask(task.id).flatMap((t) => store.threads.family(t.id))];
  const last = lastTurn(store, chats);
  const work = store.runs.list(thread.id, 1)[0];
  if (!last?.ended_at || !work || store.threads.busy(chats) || now.getTime() - Date.parse(last.ended_at) < MIN)
    return false;
  const at = now.toISOString();
  const over = task.active_until <= at;
  // Nothing holds it past its end: not a question left unanswered, a pause of its agent's nor a turn that never came.
  const asked = store.threads.context(task.thread_id).last_look === task.active_until;
  const held =
    task.awaits_owner ||
    awaiting(store, thread.id) ||
    trip(store, thread.id) ||
    agentTrip(store, thread.id, work.agent_id);
  if (over && (asked || held)) {
    if (!held || now.getTime() - Date.parse(task.active_until) >= GRACE_MS) closeEnded(store, admit, task, work);
    return true;
  }
  if (held) return false;
  if (over || (task.look_at && task.look_at <= at)) {
    look(store, admit, { task, thread, last: work, at: now, kind: over ? "last" : "again" });
    return true;
  }
  if (!task.look_at) {
    const next = new Date(Date.parse(last.ended_at) + (last.state === "completed" ? DEFAULT_LOOK_MS : RETRY_MS));
    const look_at = next.toISOString() < task.active_until ? next.toISOString() : task.active_until;
    store.tasks.change(task.id, { look_at }, "system");
  }
  return false;
}
