// A task that waits for the owner is frozen: only the owner starts a turn in its chats. What reaches it meanwhile (a
// helper's result, a command's end, another agent's words) is kept and runs once the owner acts; a nudge to go on is
// dropped. The same holds for one the owner stopped (DECISIONS.md#d-323). A task its stuck limit paused takes new results only, and keeps the rest the same way (DECISIONS.md#d-310).
import type { Task } from "@apx/protocol";
import { taskGroupOf } from "@apx/protocol/task-groups";
import type { Origin, RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { stuckTrip } from "./breaker.ts";

/** What a waker asks for, as `admit` receives it. */
type Wake = {
  thread_id: string;
  trigger: string;
  origin: Origin;
  retry_of?: string | undefined;
};

/** Asks to go on with nothing new in hand: worthless while the owner holds the task. */
const NUDGES: ReadonlySet<Origin["kind"]> = new Set(["stalled_task", "task_continue", "plan_continue"]);
/** Something new came back: enough to give a paused task one more look. */
const RESULTS: ReadonlySet<Origin["kind"]> = new Set([
  "delegation_result",
  "delegation_results",
  "task_result",
  "job",
  "workflow_result",
  "computer_ready",
]);

/** The owner's own act: their words, answer, click or connection, or an agent's turn they started. */
export function byOwner(store: Store, w: Pick<Wake, "trigger" | "origin">, hops = 0): boolean {
  const o = w.origin;
  if (w.trigger === "user" || o.kind === "go_on" || o.kind === "connected") return true;
  if (o.kind === "channel") return o.role === "owner";
  if (o.kind !== "agent" || hops > 0) return false;
  const from = store.runs.get(o.run_id);
  return from?.input ? byOwner(store, { trigger: from.trigger, origin: from.input.origin }, 1) : false;
}

/** The open task whose own chat this is (not a helper's session under it). */
export function taskOfChat(store: Store, threadId: string): Task | undefined {
  const thread = store.threads.get(threadId);
  if (!thread || thread.parent_id) return undefined;
  const task = thread.task_id ? store.tasks.get(thread.task_id) : store.tasks.byThread(threadId);
  return task?.state === "open" ? task : undefined;
}

/** Waits for the owner: a question or wait for them, their review, or their yes to a proposal ("te espera"). */
const waitsForOwner = (task: Task) => ["blocked", "proposed"].includes(taskGroupOf(task, new Set()));

/** Whether nothing but the owner may start a turn on this task now. */
function frozen(store: Store, task: Task): boolean {
  return (
    task.state === "open" &&
    (Boolean(task.paused_at) || waitsForOwner(task) || Boolean(stuckTrip(store, task.thread_id)))
  );
}

/**
 * What `admit` does with a turn: undefined runs it, `keep` holds it until the owner acts, `drop` ends it unrun.
 * The one place a frozen task is enforced, whatever woke it.
 */
export function freezeOf(store: Store, w: Wake): "keep" | "drop" | undefined {
  const task = taskOfChat(store, w.thread_id);
  // One the owner stopped goes on at their own word there or through tasks.pause, not at an agent's.
  if (byOwner(store, w, task?.paused_at ? 1 : 0)) return undefined;
  if (!task) return undefined;
  const nudge = NUDGES.has(w.origin.kind) || Boolean(w.retry_of);
  if (task.paused_at || waitsForOwner(task)) return nudge ? "drop" : "keep";
  if (!stuckTrip(store, w.thread_id)) return undefined;
  return nudge ? "drop" : RESULTS.has(w.origin.kind) ? undefined : "keep";
}

/** A turn on a frozen task: held on the task until it thaws, or ended unrun when it only asked to go on. */
export function frozenTurn(
  store: Store,
  run: RunRecord,
  task: Task,
  freeze: "keep" | "drop",
  ended: (run: RunRecord) => void,
): RunRecord {
  if (freeze === "drop") {
    const done = store.runs.setState(run, "canceled", "The task waits for the owner", { reason: "canceled" });
    ended(done);
    return done;
  }
  const held = store.threads.context(task.thread_id).frozen_runs ?? [];
  store.threads.mergeContext(task.thread_id, { frozen_runs: [...held, run.id] });
  return run;
}

/**
 * Lets a task's held turns run, in the order they came, ahead of anything queued after them: when the owner acted,
 * or once the task no longer waits. A closed (or `dropping`, about to be deleted) task's are dropped. Returns how many
 * it let run.
 */
export function thaw(
  store: Store,
  taskId: string,
  owner: boolean,
  kick: (threadId: string) => void,
  dropping = false,
): number {
  const task = store.tasks.get(taskId);
  const held = task ? (store.threads.context(task.thread_id).frozen_runs ?? []) : [];
  if (!task || !held.length || (!owner && frozen(store, task))) return 0;
  store.threads.mergeContext(task.thread_id, { frozen_runs: [] });
  const threads = new Set<string>();
  for (const id of held) {
    const run = store.runs.get(id);
    if (run?.state !== "queued") continue;
    if (task.state !== "open" || dropping) {
      store.runs.setState(run, "canceled", "The task was closed while it waited for the owner", { reason: "canceled" });
      continue;
    }
    store.runs.setState(run, "submitted");
    if (store.threads.get(run.thread_id)?.state !== "working")
      store.threads.patch(run.thread_id, { state: "submitted" });
    threads.add(run.thread_id);
  }
  // After the caller's transaction commits, like admit's own start.
  for (const id of threads) queueMicrotask(() => kick(id));
  return threads.size;
}

/** Tasks holding turns: at boot, the ones that no longer wait (or were closed) let them go. */
export function heldTasks(store: Store): string[] {
  return store.tasks
    .list({ limit: 5000, exhaustive: true })
    .filter((t) => store.threads.context(t.thread_id).frozen_runs?.length)
    .map((t) => t.id);
}
