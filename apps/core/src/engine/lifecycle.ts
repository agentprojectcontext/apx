// Turns that end outside their own loop: one whose failure handling threw, runs a crash left marked at work with no
// turn behind them, and the boot that closes what a restart cut. Each ends with a terminal state and a free chat.
import { type RunRecord, TERMINAL } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { previewOf } from "../domain/threads.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import type { Admit } from "./engine.ts";
import { closeTurnLog, freeStuckThread, recoverInterrupted, settleMessage } from "./recovery.ts";

export type TurnEnd = {
  store: Store;
  log: Log;
  ended: (run: RunRecord) => void;
  afterRun: (run: RunRecord) => void;
};

/** A turn that threw past its own handling ends failed. Each step is guarded: the store may be what broke. */
export function failCrashedRun(d: TurnEnd, run: RunRecord, err: unknown): void {
  const { store, log } = d;
  log.error({ run: run.id, err: String(err) }, "turn crashed");
  const guard = (what: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      log.error({ run: run.id, err: String(e) }, `crashed turn: ${what} failed`);
    }
  };
  let now: RunRecord | undefined;
  guard("reading the run", () => {
    now = store.runs.get(run.id);
  });
  const cur = now;
  if (!cur || TERMINAL.has(cur.state)) return;
  const reason = errorMessage(err, 200);
  const text = `Could not finish: ${reason}`;
  guard("closing its log", () => closeTurnLog(store, cur, `This turn failed: ${reason}`));
  guard("settling its reply", () =>
    settleMessage(store, cur, "the turn stopped", { type: "notice", level: "error", code: "run.failed", text }),
  );
  let done = cur;
  guard("marking it failed", () => {
    done = store.runs.setState(cur, "failed", text, { reason: "failed" });
  });
  guard("freeing its chat", () => store.threads.patch(run.thread_id, { state: "failed", preview: previewOf(text) }));
  guard("telling who waits on it", () => d.ended(done));
  if (TERMINAL.has(done.state)) guard("after-run work", () => d.afterRun(done));
}

/**
 * Stop on a chat whose runs the store says are at work with no live turn behind them (`live` false): they are closed
 * as canceled, and a chat marked at work with nothing in it is freed. How many it closed (a freed chat counts one).
 */
export function closeGhostRuns(d: TurnEnd, threadId: string, live: (runId: string) => boolean): number {
  const { store, log } = d;
  let n = 0;
  for (const run of store.runs.interrupted()) {
    if (run.thread_id !== threadId || live(run.id)) continue;
    log.warn({ run: run.id, thread: threadId }, "stop closed a run with no turn behind it");
    try {
      closeTurnLog(store, run, "The owner canceled this turn.");
    } catch (err) {
      log.error({ run: run.id, err: String(err) }, "could not close the canceled run's log");
    }
    settleMessage(store, run, "canceled", { type: "notice", level: "info", code: "run.canceled", text: "Canceled." });
    d.ended(store.runs.setState(run, "canceled", "Canceled.", { reason: "canceled" }));
    n++;
  }
  return n || Number(freeStuckThread(store, threadId));
}

export type Boot = {
  store: Store;
  log: Log;
  fanout: { restore(): void };
  inputs: { restore(): void };
  jobs: { reconcile(): void };
  workflows: { restore(): void };
  delegations: { release(threadId: string): unknown };
  admit: (a: Admit) => unknown;
  ended: (run: RunRecord) => void;
  kick: (threadId: string) => void;
  requeueWaiting: () => void;
  replyToSession: (run: RunRecord) => void;
};

/** Boot: close what a restart interrupted, then pick the durable queue back up. */
export function bootEngine(b: Boot): void {
  const { store, log, fanout, inputs, jobs, workflows, delegations, admit, ended, kick, requeueWaiting } = b;
  // Each phase on its own: one bad record must never keep the core from starting (a crash loop at boot).
  const phase = (name: string, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      log.error({ err: String(err) }, `boot: ${name} failed; carrying on`);
    }
  };
  phase("restoring fan-outs", () => fanout.restore());
  phase("restoring waiting inputs", () => inputs.restore());
  phase("reconciling jobs", () => jobs.reconcile());
  let interrupted: ReturnType<typeof recoverInterrupted> = [];
  phase("closing interrupted runs", () => {
    interrupted = recoverInterrupted(store, log);
  });
  if (interrupted.length) log.warn({ runs: interrupted.length }, "closed runs interrupted by the last restart");
  const cut: RunRecord[] = [];
  for (const { run, resume } of interrupted) {
    // The resumed turn settles the caller's card and reports to it; the cut one wakes nobody.
    if (!resume || !run.input || store.agentMigrationPending.blocked(run.agent_id, run.thread_id)) {
      cut.push(run);
      continue;
    }
    const input = run.input;
    phase(`resuming run ${run.id}`, () =>
      admit({
        thread_id: run.thread_id,
        agent_id: run.agent_id,
        trigger: run.trigger,
        origin: input.origin,
        text: input.text,
        ...(input.attachments ? { attachments: input.attachments } : {}),
        reply_to: input.reply_to ?? null,
        depth: run.depth,
        parent_run_id: run.parent_run_id,
        resume_of: run.id,
        continues: input.continues,
      }),
    );
  }
  // Only once the resumed ones hold their slots: a slot a cut delegation frees must not let a queued one in too.
  for (const run of cut) phase(`settling run ${run.id}`, () => ended(run));
  phase("recovering direct session replies", () => {
    for (const run of store.runs.pendingSessionReplies()) b.replyToSession(run);
  });
  phase("requeueing waiting messages", requeueWaiting);
  // A chat left marked at work with nothing at work in it gets its composer back.
  phase("freeing stuck chats", () => {
    const freed = store.threads.atWork().filter((id) => freeStuckThread(store, id));
    if (freed.length) log.warn({ threads: freed.length }, "freed chats left at work with nothing running");
  });
  phase("starting queued turns", () => {
    for (const threadId of store.runs.queuedThreads()) kick(threadId);
  });
  // After the resumed delegations are admitted, so they hold their slots first.
  phase("releasing held delegations", () => {
    for (const threadId of store.runs.heldParents()) delegations.release(threadId);
  });
  // Once cut steps closed and interrupted ones resumed, workflows take what ended and start what may.
  phase("restoring workflows", () => workflows.restore());
}
