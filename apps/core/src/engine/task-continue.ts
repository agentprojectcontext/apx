// A task turn that ends with the task still in progress goes on at once, part by part, instead of waiting for the
// stall watch: an agent that ran out of steps or stopped at "I'll continue" picks up where it was (DECISIONS.md#d-162).
// A native step cap ends a part, not a progressing task. Other unfinished answers have a bounded follow-up.
import type { Origin, RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { columnsOf } from "../domain/tasks.ts";
import { agentTrip, tellStuck, trip } from "./breaker.ts";
import type { AdmitFn } from "./engine.ts";
import { MAX_AUTO_PARTS, recordVerification, stalled, verifiedCheck } from "./progress.ts";
import { leftBehind, nextStage, openStage, tooManyStages } from "./task-next-stage.ts";
import { leaveToOwner } from "./task-stall.ts";

type Continue = Extract<Origin, { kind: "task_continue" }>;

/** The continuations that led to `run` in its chat, newest first, back to the turn that started this stretch. */
function parts(store: Store, threadId: string): RunRecord[] {
  const out: RunRecord[] = [];
  for (const r of store.runs.list(threadId, MAX_AUTO_PARTS + 2)) {
    // A stage's first turn begins a stretch, though APX started it.
    if (r.input?.origin.kind !== "task_continue" || r.input.origin.stage) break;
    out.push(r);
  }
  return out;
}

/** A teammate this chat's agent asked on the task is still answering: its answer comes back to this chat. */
function awaitingTeammate(store: Store, taskThread: string, threadId: string): boolean {
  return store.threads
    .sessions(taskThread)
    .some((t) => store.threads.context(t.id).consult?.asker?.thread === threadId && store.threads.busy([t.id]));
}

/** Something comes back to this chat on its own: a helper's result, a question's answer, a command's end, the owner. */
export function awaiting(store: Store, threadId: string): boolean {
  return (
    store.threads.busy([threadId]) ||
    store.inputs.blocks(threadId) ||
    store.runs.activeDelegations(threadId) > 0 ||
    store.runs.held(threadId).length > 0 ||
    store.jobs.running().some((j) => j.thread_id === threadId && j.background)
  );
}

/** A subtask someone works on: its close comes back to its parent. A draft nobody holds brings nothing back. */
const worked = (t: { assignee?: string | null; proposed?: boolean | null }) => Boolean(t.assignee) && !t.proposed;

/** Put back in the board's first column after leaving it: parked until someone starts it again (DECISIONS.md#d-316). */
function parked(store: Store, task: { id: string; status: string }): boolean {
  if (task.status !== columnsOf(store)[0]?.id) return false;
  const moved = store.tasks.events(task.id).findLast((e) => typeof e.data.status === "string");
  return Boolean(moved && moved.op !== "create" && moved.data.status === task.status);
}

/** Starts the next part of `run`'s task when its turn ended with the task in progress and nothing else to come. */
export function continueTask(store: Store, admit: AdmitFn, run: RunRecord): RunRecord | undefined {
  // A stopped turn is the owner's word; a failed one is the provider's or APX's, told on its own.
  if (run.state !== "completed" || run.end_reason === "provider_limit") return undefined;
  const thread = store.threads.get(run.thread_id);
  const task = thread?.task_id ? store.tasks.get(thread.task_id) : undefined;
  if (!thread || !task || thread.agent_ids[0] !== run.agent_id || task.assignee !== run.agent_id) return undefined;
  // An engine's session (Claude Code, Codex) helped with a piece: its answer went back to the chat that works the task,
  // and it has no tool to move or close one.
  if (thread.engine) return undefined;
  // In review it is someone else's turn; otherwise the agent working it is on it, unless it was parked.
  if (task.state !== "open" || task.status === "review" || task.awaits_owner || task.proposed || task.paused_at)
    return undefined;
  if (parked(store, task) || leftBehind(store, task, thread)) return undefined;
  // Something else comes back here on its own: a subtask's close, a teammate's answer, or what `awaiting` names.
  if (
    store.tasks.list({ state: "open", parent: task.id, limit: 50 }).some(worked) ||
    awaiting(store, thread.id) ||
    awaitingTeammate(store, task.thread_id, thread.id) ||
    agentTrip(store, thread.id, run.agent_id)
  )
    return undefined;
  const recent = store.runs.list(thread.id, MAX_AUTO_PARTS + 2);
  if (recent[0]?.id !== run.id) return undefined;
  const ctx = store.threads.context(task.thread_id);
  const steps = store.runs.steps(run.id);
  const verified = Boolean(
    run.ended_at && verifiedCheck(steps) && recordVerification(store, thread.id, run.agent_id, run.ended_at),
  );
  // Getting nowhere stops it like a spent budget does, and the owner hears it.
  if (trip(store, thread.id)) {
    tellStuck(store, thread.id);
    return undefined;
  }
  // Its agent said when to look again, or it was its last turn: the clock goes on from here (engine/task-active.ts).
  if (task.active_until && (task.look_at || ctx.last_look === task.active_until)) return undefined;
  const stage = nextStage(store, task, thread);
  if (stage && tooManyStages(store, task)) {
    leaveToOwner(store, task, thread.id, "stages");
    return undefined;
  }
  if (stage)
    return store.tx(() =>
      admit({
        thread_id: openStage(store, task, thread, run, stage).id,
        agent_id: run.agent_id,
        trigger: "system",
        origin: {
          kind: "task_continue",
          from_run: run.id,
          task_id: task.id,
          title: task.title.slice(0, 120),
          part: 1,
          stage: stage.title,
        },
        text: `${task.title}: ${stage.title}`,
        reply_to: run.input?.reply_to,
      }),
    );
  const done = parts(store, thread.id);
  const capped = run.end_reason === "step_limit" && (run.harness ?? "native") === "native";
  // A look that ended without saying when to look again found nothing to do: the next one is a day later.
  const began = recent[done.length]?.input?.origin;
  if (task.active_until && !capped && began?.kind === "task_continue" && began.look) return undefined;
  if (!capped && done.length >= MAX_AUTO_PARTS) return undefined;
  const previous = recent.slice(1);
  if (capped) {
    const advancedPlan = !!run.started_at && !!ctx.progress_at && ctx.progress_at >= run.started_at;
    const earlier = previous.flatMap((r) => store.runs.steps(r.id));
    const milestone = ctx.progress_at ?? task.created_at;
    if (!advancedPlan && !verified) {
      if (ctx.effect_progress === milestone || stalled(steps) || stalled(steps, earlier)) return undefined;
      store.threads.mergeContext(task.thread_id, { effect_progress: milestone });
    }
  } else if (done.length && !verified && stalled(steps, previous[0] ? store.runs.steps(previous[0].id) : [])) {
    return undefined;
  }
  const last = run.input?.origin;
  const origin: Continue = {
    kind: "task_continue",
    from_run: run.id,
    task_id: task.id,
    title: task.title.slice(0, 120),
    part: last?.kind === "task_continue" ? last.part + 1 : 2,
    ...(!capped ? { of: MAX_AUTO_PARTS + 1 } : {}),
  };
  return admit({
    thread_id: thread.id,
    agent_id: run.agent_id,
    trigger: "system",
    origin,
    text: `${task.title}: go on`,
    reply_to: run.input?.reply_to,
  });
}

/** Mark the previous boundary only once the new part actually starts. */
export function markContinuedPart(store: Store, start: RunRecord): void {
  const origin = start.input?.origin;
  if (start.state !== "working" || origin?.kind !== "task_continue" || !origin.from_run) return;
  const prior = store.runs.get(origin.from_run);
  if (prior?.end_reason !== "step_limit" || prior.thread_id !== start.thread_id || prior.agent_id !== start.agent_id)
    return;
  const message = prior.message_id ? store.messages.get(prior.message_id) : undefined;
  if (message)
    store.messages.update({
      ...message,
      parts: message.parts.map((p) =>
        p.type === "notice" && p.code === "run.stepLimit"
          ? {
              ...p,
              level: "info",
              code: "run.partContinued",
              text: "Part ended. APX started the next part of this task.",
            }
          : p,
      ),
    });
}
