import type { Task, Thread } from "@apx/protocol";
import { placeName, worksForOwner } from "../domain/owner-work.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { conflict } from "../errors.ts";
import { redactSecrets } from "../redact-secrets.ts";
import { cap, fromTeam, hasUntrusted, untrusted } from "../tools/result.ts";
import type { Asker } from "./task-work.ts";
import { digest } from "./work-state.ts";

export function runLineage(store: Store, run: Pick<RunRecord, "id" | "thread_id">): string[] {
  const visited = new Set<string>();
  let id: string | undefined = run.id;
  while (id && !visited.has(id)) {
    const previous = store.runs.get(id);
    if (previous?.thread_id !== run.thread_id) break;
    visited.add(id);
    id = previous.input?.resume_of;
  }
  return [...visited];
}

const resumes = (store: Store, run: Pick<RunRecord, "id" | "thread_id">, target: string | undefined) =>
  Boolean(target && runLineage(store, run).includes(target));

export function handedOff(store: Store, run: Pick<RunRecord, "id" | "thread_id">): string | undefined {
  const handoff = store.threads.context(run.thread_id).task_handoff;
  return handoff && resumes(store, run, handoff.run)
    ? `Execution transferred to task ${handoff.task}. Do not run more tools or duplicate its work. End this turn with a short acknowledgment.`
    : undefined;
}

/** A transfer cannot strand helpers whose results still belong to the original chat. */
export function checkSelfHandoff(store: Store, asker: Asker, project: string | undefined): boolean {
  if (asker.kind !== "agent") return false;
  const source = store.threads.get(asker.thread_id);
  const run = store.runs.get(asker.run_id);
  if (!source || !run || run.ended_at) return false;
  if (run.agent_id !== asker.id || run.thread_id !== source.id)
    throw conflict("the source run belongs to another executor");
  const transferred = handedOff(store, run);
  if (transferred) throw conflict(transferred);
  if (source.project_id !== project && !crossesFreely(store, source, project))
    throw conflict("a self-handoff must stay in the current project");
  // Only APX's own loop can pause where it is; an outside engine's session is offered no task tools (DECISIONS.md#d-313).
  if ((run.harness ?? "native") !== "native")
    throw conflict("an outside engine's turn cannot transfer execution: continue the current work here");
  const context = store.threads.context(source.id);
  if (context.client || context.room || store.settings.read("computer_chats").includes(source.id))
    throw conflict("this chat cannot transfer execution to a separate task session; continue here");
  if (runLineage(store, run).some((id) => store.runs.children(id).length))
    throw conflict(
      "already delegated work in this turn: continue here with the existing helpers; do not create another executor",
    );
  // The call that hands it on is itself running: a task's own, or a start the owner's yes to its card answered.
  const handing = ["task_create", "task_update", "start_session"];
  if (store.runs.steps(run.id).some((step) => step.state === "running" && !handing.includes(step.tool)))
    throw conflict("another tool is still running in this turn: finish it before transferring execution");
  // In Home the family is every topic of the owner's, not the work handed on (DECISIONS.md#d-322).
  if (source.kind !== "home" && store.threads.busy(store.threads.family(source.id), run.id))
    throw conflict(
      "this chat still has active helpers, jobs or queued turns: finish them here before transferring execution",
    );
  return true;
}

/** The owner's own work may carry on in another project, unless either one is being moved (DECISIONS.md#d-271). */
function crossesFreely(store: Store, source: Thread, project: string | undefined): boolean {
  const moving = new Set(store.projectProtection.list().map((p) => p.project));
  const fenced = (id: string | undefined) => Boolean(id && moving.has(id));
  return worksForOwner(store, source) && !fenced(source.project_id) && !fenced(project);
}

export function markHandoff(store: Store, task: Task, asker: Asker, work: RunRecord): void {
  if (asker.kind !== "agent" || task.assignee !== asker.id) return;
  const source = store.runs.get(asker.run_id);
  if (!source || source.ended_at) return;
  store.threads.mergeContext(asker.thread_id, { task_handoff: { task: task.id, run: source.id } });
  const from = { thread: asker.thread_id, run: source.id };
  store.threads.mergeContext(work.thread_id, { handoff_from: from });
  store.threads.mergeContext(task.thread_id, { handoff_from: from });
}

export function handoffBrief(store: Store, thread: string): string {
  const from = store.threads.context(thread).handoff_from;
  if (!from) return "";
  const source = store.threads.get(from.thread);
  const target = store.threads.get(thread);
  const run = store.runs.get(from.run);
  if (!source || !target || !run || run.thread_id !== source.id) return "";
  if (source.project_id !== target.project_id && !crossesFreely(store, source, target.project_id)) return "";
  const elsewhere = source.project_id !== target.project_id ? ` (in ${placeName(store, source.project_id)})` : "";
  const steps = store.runs.steps(run.id).filter((s) => s.state === "ok" || s.state === "error");
  return cap(
    [
      `Existing work transferred from chat ${source.id}${elsewhere}, run ${run.id}. Continue it here; the originating turn cannot execute more tools. Read the existing findings before doing research or launching helpers again.`,
      untrusted(
        "handoff_findings",
        {},
        JSON.stringify({
          request: cap(redactSecrets(run.input?.text ?? ""), 4000),
          steps: steps
            .slice(-12)
            .map((s) => ({ tool: s.tool, state: s.state, result: cap(redactSecrets(s.result ?? ""), 600) })),
        }),
      ),
    ].join("\n"),
    12000,
  );
}

/** Whether a chat's turns read content from outside APX, or worked for someone other than the owner. */
export function readOutside(store: Store, threadId: string): boolean {
  const thread = store.threads.get(threadId);
  if (!thread || !worksForOwner(store, thread) || store.threads.context(threadId).compaction?.untrusted) return true;
  if (store.modelLog.list(threadId).some((e) => hasUntrusted(JSON.stringify(e.item)))) return true;
  return store.runs
    .list(threadId, PROMOTED_RUNS)
    .some(
      (r) =>
        Boolean(r.input?.origin.kind === "agent" && r.input.origin.outside) ||
        store.runs.steps(r.id).some((s) => hasUntrusted(s.result ?? "")),
    );
}

const PROMOTED_RUNS = 30;
const SEED_TAG = "delegated_session";
/** Whether a turn's input carries the seed from the delegated chat `chat` (its envelope, as promotedBrief opens it). */
export const seedIn = (input: string, chat: string | undefined): boolean =>
  Boolean(chat) && input.includes(`<${SEED_TAG} chat="${chat}"`);
const PROMOTED_CHARS = 1500;

const stagesOf = (store: Store, task: string): string[] =>
  store.taskStages
    .list(task)
    .slice(-12)
    .map((s) => redactSecrets(`Stage ${s.state}: ${s.title}${s.note ? ` (${cap(s.note, 200)})` : ""}`));

/**
 * For the first turn of a session the owner made from a delegated one (sessions.promote): what that one was asked and
 * did, kept by APX from its turns, as data from the team or, when it read outside content, untrusted. None afterwards,
 * and none for an engine session, which goes on in its own conversation (DECISIONS.md#d-322).
 */
export function promotedBrief(store: Store, thread: Pick<Thread, "id" | "engine">): string | undefined {
  const ctx = store.threads.context(thread.id);
  const fromId = ctx.promoted_from;
  if (!fromId || thread.engine || ctx.promoted_seeded) return undefined;
  const source = store.threads.get(fromId);
  if (!source) return undefined;
  const runs = store.runs
    .list(source.id, PROMOTED_RUNS)
    .filter((r) => r.ended_at)
    .reverse();
  const task = ctx.from_task ? store.tasks.get(ctx.from_task) : undefined;
  const caller = store.agents.get(store.threads.get(source.parent_id ?? "")?.agent_ids[0] ?? "")?.name ?? "its caller";
  // A later stage's first turn is APX's: what the owner asked is on the task.
  const staged = task && store.threads.context(source.id).stage_from;
  const words = staged ? `${task.title}\n${task.description}` : runs[0]?.input?.text;
  const asked = cap(redactSecrets(words ?? ""), PROMOTED_CHARS);
  const body = [
    `Title: ${source.title}`,
    asked ? `Asked: ${asked}` : "",
    ...(task ? stagesOf(store, task.id) : []),
    ...digest(store, runs, PROMOTED_CHARS).map(redactSecrets),
  ]
    .filter(Boolean)
    .join("\n");
  const wrap = readOutside(store, source.id) ? untrusted : fromTeam;
  if (task)
    return [
      `This chat goes on from task ${task.id}, which is ${task.state !== "open" ? "finished" : task.paused_at ? "stopped" : "going on by itself"}: the owner took it here and does it with you. Leave the task as it is unless they say. What was done in it:`,
      wrap(SEED_TAG, { chat: source.id }, body),
      `read_chat ${source.id} reads all of it; task_get ${task.id}, the task.`,
    ].join("\n");
  return [
    `This session was work ${caller} delegated (chat ${source.id}); the owner made it theirs. They write here now, and its result no longer goes back to ${caller}. What it did:`,
    wrap(SEED_TAG, { chat: source.id }, body),
    `read_chat ${source.id} reads all of it.`,
  ].join("\n");
}
