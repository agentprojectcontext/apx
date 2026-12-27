// A task an agent was working on can stop with nobody on it: a result nobody picked up, a turn that ended without
// closing it or saying what it waits for. The office clock finds these from the store alone (no model call), asks the
// agent once to go on, and tells the owner if it stops again.
import type { Task, Thread } from "@apx/protocol";
import { LIMIT_RESUME_WITHIN_MS } from "@apx/protocol/unanswered";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { noticeTaskStalled } from "../domain/task-attention.ts";
import { manualTaskWait } from "../domain/task-input-wait.ts";
import { primaryTaskSession } from "../domain/task-session.ts";
import { agentTrip, trip } from "./breaker.ts";
import type { AdmitFn } from "./engine.ts";
import { homeFollows, QUIET_MS, STALL_BY, takenUpAt } from "./home-news.ts";
import { stalledWords } from "./owner-words.ts";
import { settledAt } from "./task-stuck.ts";

/** How long after its last turn ended, with nothing running, a task counts as stalled. */
export const STALL_AFTER_MS = 20 * 60_000;
/** Work stopped longer ago is told, not started again: the owner may have forgotten it, or not want it any more. */
const REVIVE_WITHIN_MS = LIMIT_RESUME_WITHIN_MS;
/** Left alone for this long, Home asks once whether to close it instead (home-news.ts). */
const STALL_WITHIN_MS = QUIET_MS;

type Stall = { task: Task; thread: Thread; last: RunRecord; ids: string[]; quiet: number; up: string };

/** The latest finished turn in these threads, or undefined when one is still running, queued or asking the owner. */
export function lastTurn(store: Store, ids: string[]): RunRecord | undefined {
  if (store.threads.busy(ids) || ids.some((id) => store.inputs.blocks(id))) return undefined;
  return ids
    .flatMap((id) => store.runs.list(id, 1))
    .filter((r) => r.ended_at)
    .sort((a, b) => (b.ended_at ?? "").localeCompare(a.ended_at ?? ""))[0];
}

/** How many tasks in progress one check looks at, and how many agents it asks to go on (DECISIONS.md#d-206). */
export const STALL_PAGE = 100;
export const STALL_AT_ONCE = 3;
/** Where the last check stopped: the next one goes on from there, so every task in progress gets its turn. */
const STALL_CURSOR = "task_stall_after";

/**
 * A task in progress whose agent's chats went quiet: not waiting for the owner, on a subtask or on the breaker, nor
 * stopped by the owner.
 */
function stalledTask(store: Store, id: string, now: Date, held: ReadonlySet<string>): Stall | undefined {
  const task = store.tasks.get(id);
  const agent = task?.assignee;
  if (!task || !agent || held.has(task.id)) return undefined;
  // The chat that works it: an engine's session on it only helped, and has no tool to move or close a task.
  const thread =
    primaryTaskSession(store, task) ??
    store.threads.byTask(task.id).findLast((t) => t.agent_ids[0] === agent && !t.engine);
  if (!thread || trip(store, thread.id) || agentTrip(store, thread.id, agent)) return undefined;
  const ids = [task.thread_id, ...store.threads.family(thread.id)];
  const last = lastTurn(store, ids);
  // Taken up again, or what it waited for settled, it is quiet since then: its last turn may be weeks old.
  const up = [takenUpAt(store, id), settledAt(store, task)].sort().at(-1) ?? "";
  const quiet = last?.ended_at ? now.getTime() - Date.parse(up > last.ended_at ? up : last.ended_at) : 0;
  if (!last || last.state === "canceled") return undefined;
  // Within a day the limit's own clock picks it up (provider-limit.ts); after that nothing would.
  if (last.end_reason === "provider_limit" && quiet <= REVIVE_WITHIN_MS) return undefined;
  // A commitment, or a task with a blocked contact: Home never follows those, so old ones are left alone.
  if (quiet > REVIVE_WITHIN_MS && !homeFollows(store, task)) return undefined;
  if (quiet < STALL_AFTER_MS || quiet > STALL_WITHIN_MS) return undefined;
  return { task, thread, last, ids, quiet, up };
}

/**
 * The next tasks in progress after the saved cursor, wrapping once to the start: at most a page, so a large office is
 * looked at over several checks instead of only its most recently active tasks.
 */
function nextInProgress(store: Store): { ids: string[]; save: (upTo: string) => void } {
  const after = store.settings.get(STALL_CURSOR) ?? "";
  const ids = store.taskLanes.inProgress(after, STALL_PAGE);
  if (after && ids.length < STALL_PAGE)
    for (const id of store.taskLanes.inProgress("", STALL_PAGE - ids.length)) if (id <= after) ids.push(id);
  return {
    ids,
    // Past the end, the next check starts over.
    save: (upTo) => store.settings.set(STALL_CURSOR, upTo === ids.at(-1) && ids.length < STALL_PAGE ? "" : upTo),
  };
}

/** From here it is the owner's to decide: it waits for them, so it is reminded and ends like any other wait. */
export function leaveToOwner(
  store: Store,
  task: Task,
  threadId: string,
  why: Parameters<typeof stalledWords>[2],
  quiet = false,
): void {
  const words = stalledWords(store, store.agents.get(task.assignee ?? "")?.name ?? task.assignee ?? "", why);
  if (homeFollows(store, task))
    store.tasks.change(task.id, { awaits_owner: manualTaskWait(store, task, true) }, STALL_BY, words);
  if (!quiet) noticeTaskStalled(store, task, threadId, words);
}

/** Whether the owner wrote in these chats since `at`: the agent may be asked to go on again after a new stop. */
const ownerWroteSince = (store: Store, ids: string[], at: string) =>
  ids.some((id) => store.runs.list(id, 20).some((r) => r.trigger === "user" && r.started_at > at));

/**
 * Asks each stalled task's agent to go on, once until the owner writes there again; a task that stops again meanwhile
 * waits for the owner, who hears it in the tray and in Home (home-news.ts), once per stop.
 */
export function reviveStalled(store: Store, admit: AdmitFn, now: Date): { revived: number; told: number } {
  let revived = 0;
  let told = 0;
  const held = new Set(
    store.threads.holding().flatMap((id) => (store.threads.context(id).held ?? []).map((h) => h.task)),
  );
  const { ids, save } = nextInProgress(store);
  let upTo = "";
  for (const id of ids) {
    // The rest wait for the next check, from here: a backlog never starts many agents at once.
    if (revived >= STALL_AT_ONCE) break;
    upTo = id;
    const stalled = stalledTask(store, id, now, held);
    if (!stalled) continue;
    const { task, thread, last, ids: chats, quiet, up } = stalled;
    const asked = store.threads.context(thread.id).stall;
    const stall = asked && up >= asked.revived_at ? undefined : asked;
    const old = quiet > REVIVE_WITHIN_MS;
    if (old || (stall && !ownerWroteSince(store, chats, stall.revived_at))) {
      if (stall?.told === last.id) continue;
      const why = last.end_reason === "provider_limit" ? "limit" : old ? "old" : "again";
      store.tx(() => {
        // Found days later, often several at once: Home tells them together, with no notice each.
        leaveToOwner(store, task, thread.id, why, old);
        store.threads.mergeContext(thread.id, { stall: { revived_at: now.toISOString(), ...stall, told: last.id } });
      });
      told++;
      continue;
    }
    const said = store.messages.add({
      thread_id: thread.id,
      author: { kind: "system" },
      parts: [
        {
          type: "notice",
          level: "info",
          code: "task.stalled",
          text: "Nothing was running on this task: APX asked the agent to go on or say what it waits for.",
        },
      ],
    });
    // Not the owner's words: it starts no new budget window and releases nothing the breaker holds.
    try {
      admit({
        thread_id: thread.id,
        agent_id: task.assignee ?? "",
        trigger: "system",
        origin: { kind: "stalled_task", task_id: task.id, title: task.title },
        text: "",
        depth: last.depth,
      });
    } catch {
      // Refused for now (its project is moving, say): the next check asks again, and the others go on.
      store.messages.drop(thread.id, [said.id]);
      continue;
    }
    store.threads.mergeContext(thread.id, { stall: { revived_at: now.toISOString() } });
    revived++;
  }
  if (upTo) save(upTo);
  return { revived, told };
}
