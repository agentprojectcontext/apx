// A task that follows something for days (DECISIONS.md#d-335): its agent says when to look again and APX brings it back
// then, in a chat of that day. On its last day it is asked for the summary that closes it; if it gives none, APX closes.
import { SUPER_AGENT_ID, type Task, type Thread } from "@apx/protocol";
import { ownerIdentity, ownerTimeZone } from "../domain/owner.ts";
import type { RunRecord } from "../domain/runs.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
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
/** When its agent did not say: a day later, or an hour after a turn that failed, twice as long each time it fails again. */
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

/** Whether a turn did not get to work: its model failed or is out of quota. */
const failed = (run: RunRecord): boolean => run.state === "failed" || run.end_reason === "provider_limit";

/** Starts another look: in the chat of that day, or in the one its work cannot leave. */
function look(
  store: Store,
  admit: AdmitFn,
  o: { task: Task; thread: Thread; last: RunRecord; at: Date; kind: "again" | "last" },
): void {
  const { task, thread, last, at, kind } = o;
  const title = dayOf(store, at);
  store.tx(() => {
    const fails = store.threads.context(task.thread_id).look_fails ?? 0;
    store.threads.mergeContext(task.thread_id, {
      ...(kind === "last" ? { last_look: task.active_until } : {}),
      // Each look has the progress guard's whole measure: a month of them is no agent going round in circles.
      looked_at: new Date().toISOString(),
      look_fails: failed(last) ? fails + 1 : undefined,
    });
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
function closeEnded(store: Store, admit: AdmitFn, task: Task, last?: RunRecord): void {
  const by = last?.agent_id ?? task.assignee ?? store.threads.get(HOME_THREAD_ID)?.agent_ids[0] ?? SUPER_AGENT_ID;
  const closed = store.tasks.change(
    task.id,
    // Nobody ever worked on it: it did not get done.
    { state: last ? "done" : "dropped", awaits_owner: false },
    by,
    (last && task.summary) || endedWords(store),
    last && { thread: last.thread_id, run: last.id },
  );
  if (!closed) return;
  settleTaskOffers(store, closed);
  reportClose(store, admit, task.id);
}

const endedWords = (store: Store) =>
  ownerIdentity(store).language === "en" ? "Its last day came." : "Llegó su último día.";

/**
 * Brings back the active tasks whose time to look came, and ends those whose last day came; how many it moved. `stop`
 * lets go of what an ended task still had waiting: a question's turn, results kept for it.
 */
export function tickActive(store: Store, admit: AdmitFn, now: Date, stop?: (task: string) => void): number {
  let started = 0;
  let ended = 0;
  const at = now.toISOString();
  for (const id of store.taskLanes.active()) {
    const task = store.tasks.get(id);
    if (!task?.active_until) continue;
    const does = step(store, { ...task, active_until: task.active_until }, now);
    if (!does) continue;
    if (does.kind === "end") {
      closeEnded(store, admit, task, does.last);
      stop?.(id);
      ended++;
    } else if (does.kind === "later") store.tasks.change(id, { look_at: does.at }, "system");
    else if (started < AT_ONCE) {
      try {
        look(store, admit, { ...does, task, at: now });
        started++;
      } catch {
        // Refused for now (its project is moving, say): the next check asks again, and the others go on.
      }
    }
  }
  // Nobody has it, so no turn will ever end it.
  for (const id of store.taskLanes.endedUnheld(at)) {
    const task = store.tasks.get(id);
    if (!task) continue;
    closeEnded(store, admit, task);
    stop?.(id);
    ended++;
  }
  return started + ended;
}

type Step =
  | { kind: "again" | "last"; thread: Thread; last: RunRecord }
  | { kind: "later"; at: string }
  | { kind: "end"; last?: RunRecord };

/** What the clock does with one task now, if anything. */
function step(store: Store, task: Task & { active_until: string }, now: Date): Step | undefined {
  const at = now.toISOString();
  const over = task.active_until <= at;
  const thread = primaryTaskSession(store, task);
  const work = thread && store.runs.list(thread.id, 1)[0];
  // Not begun yet: the office's pickup starts it, unless its end came first.
  if (!thread || !work) return over ? { kind: "end" } : undefined;
  const chats = [task.thread_id, ...store.threads.byTask(task.id).flatMap((t) => store.threads.family(t.id))];
  const late = now.getTime() - Date.parse(task.active_until) >= GRACE_MS;
  // Nothing holds it past its end and that grace: a question left unanswered, a pause of its agent's, a helper. Only a
  // turn at work is let finish.
  if (late) {
    const working = chats.some((id) => store.runs.list(id, 5).some((r) => r.state === "working"));
    return working ? undefined : { kind: "end", last: work };
  }
  const last = lastTurn(store, chats);
  if (!last?.ended_at || store.threads.busy(chats) || now.getTime() - Date.parse(last.ended_at) < MIN) return undefined;
  const { last_look, look_fails = 0 } = store.threads.context(task.thread_id);
  if (
    task.awaits_owner ||
    awaiting(store, thread.id) ||
    trip(store, thread.id) ||
    agentTrip(store, thread.id, work.agent_id)
  )
    return undefined;
  // A turn its provider's limit stopped is picked up once the limit lifts (provider-limit.ts): no other one meanwhile.
  const lifts = last.end_reason === "provider_limit" ? Date.parse(last.resets_at ?? last.ended_at) + RETRY_MS : 0;
  if (now.getTime() < lifts) return undefined;
  if (over) return last_look === task.active_until ? { kind: "end", last: work } : { kind: "last", thread, last: work };
  if (task.look_at) return task.look_at <= at ? { kind: "again", thread, last: work } : undefined;
  const wait = failed(last) ? Math.min(RETRY_MS * 2 ** look_fails, DEFAULT_LOOK_MS) : DEFAULT_LOOK_MS;
  const next = new Date(Date.parse(last.ended_at) + wait).toISOString();
  return { kind: "later", at: next < task.active_until ? next : task.active_until };
}
