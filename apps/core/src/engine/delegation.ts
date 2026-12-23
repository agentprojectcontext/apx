// The one way an agent asks another: a sub-thread with a durable child run. The caller may wait for it inside its
// turn; past that (or when the caller's turn ends for any reason) the result comes back to the caller's thread as
// a new input. See DECISIONS.md#d-009
import { DEFAULT_AUTONOMY, type Message, type Part, type Thread, type WritePolicy } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { isOwnersSession, placeName, worksForOwner } from "../domain/owner-work.ts";
import { worksIn } from "../domain/projects.ts";
import { type DelegationResult, type Origin, type RunRecord, TERMINAL } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { taskMode } from "../domain/task-session.ts";
import { strictestWrite, type Worker, worksInFolder } from "../domain/threads.ts";
import { agentReply } from "../tools/agents.ts";
import { folderInProject, ownerFolder, readOnlyFolders } from "../tools/folders.ts";
import { modeOf, reachOf, withProjectAutonomy } from "../tools/policy.ts";
import { fromTeam, inlineName } from "../tools/result.ts";
import { ancestors } from "./ancestry.ts";
import { agentTripped, heldNotice, tellStuck, tripped } from "./breaker.ts";
import type { Display } from "./display.ts";
import type { Admit } from "./engine.ts";
import { hatsOver, passHat } from "./hats.ts";
import { MAX_ACTIVE_DELEGATIONS, MAX_DEPTH } from "./limits.ts";
import { MAX_AUTO_PARTS, stalled } from "./progress.ts";
import { answerOf as answered, type Outcome, outcomeNote, outcomeOf } from "./run-outcome.ts";
import { soFar } from "./so-far.ts";
import { withFilesNote } from "./task-files.ts";
import { runLineage } from "./task-handoff.ts";

/** A teammate's newer words reaching the turn already working on what it asked before (DECISIONS.md#d-222). */
function teamAddsMidTurn(from: string, text: string): string {
  return `${fromTeam("agent_message", { from }, text)}\n${inlineName(from)}, who asked for the work you are doing, wrote this while you were at it. It is newer than that request: if it pauses, stops or changes it, follow it before your next step, and say what you stopped.`;
}

/** `display`: the answer the caller is writing; a workflow resumed by the owner has none (its card is updated in place). */
export type Caller = { run: RunRecord; agent: AgentRecord; display?: Display | undefined };

/** A session a workflow's step opened: its end goes to the workflow (DECISIONS.md#d-273). */
export type WorkflowMark = { id: string; key: string };

/** A delegation that was opened: its session, its run and what the caller is told about where it works. */
export type Opened = { sub: Thread; child: RunRecord; name: string; who: string; at: string; queued: boolean };

/**
 * Whom to ask: an agent (its latest session here, else a new one), a session by name or id (the same agent, with its context), or both. A
 * worker instead of an agent is the caller itself under instructions it writes for the task.
 */
export type DelegateTo = {
  agent?: AgentRecord | undefined;
  session?: string | undefined;
  /** Display text only; the complete task remains the child's input. */
  question?: string | undefined;
  worker?: Worker | undefined;
  /** The project the task is about: the session works in its folder. */
  project?: string | undefined;
  /** A folder inside that project to work in (relative to it, or absolute), instead of its root. */
  folder?: string | undefined;
  /** How far the session may change that folder: never further than the caller may. */
  write?: WritePolicy | undefined;
  /** Explicitly different work from this turn's task assignments, not a retry of their goal. */
  independent?: boolean | undefined;
};

/** Where a delegated session works in a folder: the folder and the write policy it gets. */
type Workspace = { cwd: string; write: WritePolicy };

/**
 * Whether every agent in a delegation reaches every folder on its own (total, or acting outside on its own): only then
 * may a session work in a folder that is none of the owner's projects. Each agent's own mode, never one narrower.
 */
function chainReachesAll(store: Store, parent: Thread, agents: AgentRecord[]): boolean {
  const above = [parent, ...ancestors(store, parent.id)];
  const picked = (t: Thread) =>
    store.threads.context(t.id).flow_step || store.threads.context(t.id).routine_autonomy || taskMode(store, t.id);
  if (above.some(picked)) return false;
  const chain = [...agents, ...above.flatMap((t) => store.agents.get(t.agent_ids[0] ?? "") ?? [])];
  return chain.every((a) => reachOf(withProjectAutonomy(store, a)) === "all");
}

/**
 * The folder a delegation works in, when the caller named one or a write policy (then the project's root), or why
 * not. Its write policy is the strictest of the caller's thread, the caller's autonomy (its project's when it has
 * none) and the one asked for: a delegation never gets further than its caller (DECISIONS.md#d-104). Working for the
 * owner, the folder may be in any of the owner's projects or their worktrees (`where` names it, DECISIONS.md#d-271).
 */
export function workspaceOf(
  store: Store,
  caller: AgentRecord,
  callee: AgentRecord,
  parent: Thread,
  projectId: string | undefined,
  req: Pick<DelegateTo, "folder" | "write">,
  home?: string,
): (Workspace & { where?: string }) | undefined | string {
  // Asked for nothing, no folder of its own: our loop works in its project anyway, an outside engine on APX's side.
  if (req.folder === undefined && !req.write) return undefined;
  let cwd: string;
  let where: string | undefined;
  try {
    if (home && worksForOwner(store, parent)) {
      const anywhere = chainReachesAll(store, parent, [caller, callee]);
      const found = ownerFolder(store, home, projectId, req.folder, {
        anywhere,
        readOnly: readOnlyFolders(store, parent),
      });
      cwd = found.dir;
      if (found.project) where = placeName(store, found.project);
    } else cwd = folderInProject(store, projectId, req.folder);
  } catch (err) {
    const why = (err as Error).message;
    return `refused: ${why.startsWith("needs") ? `a folder to work in ${why}` : why}`;
  }
  const own: WritePolicy | undefined = worksInFolder(parent) ? parent.write : undefined;
  const forTask = taskMode(store, parent.id)?.mode;
  // Never more than the caller may, the callee may, or the project it works in lets anyone (a super-agent in total
  // mode does not lift a project kept to manual). See DECISIONS.md#d-126
  const ceiling = strictestWrite(
    own ?? writeOfMode(modeOf(withProjectAutonomy(store, caller))),
    writeOfMode(modeOf(withProjectAutonomy(store, callee))),
    writeOfMode(store.projects.get(projectId ?? "")?.autonomy ?? DEFAULT_AUTONOMY),
    // The mode the owner picked for the caller's task narrows it too, never widens it.
    ...(forTask ? [writeOfMode(forTask)] : []),
  );
  return { cwd, write: strictestWrite(ceiling, req.write ?? ceiling), ...(where ? { where } : {}) };
}

/** The most a mode lets an agent change files: plan reads, manual asks, the rest go ahead. */
const writeOfMode = (mode: string): WritePolicy => (mode === "plan" ? "read-only" : mode === "manual" ? "ask" : "auto");

/** How much of an answer its card keeps: the whole report, short of a runaway one. */
const REPORT_CHARS = 6000;

const tookMs = (run: RunRecord) =>
  run.ended_at ? Math.max(0, new Date(run.ended_at).getTime() - new Date(run.started_at).getTime()) : undefined;

/** The card a delegated run shows once it ended: its state, what it answered and how long it took. */
export function reportCard(
  p: Extract<Part, { type: "subthread" }>,
  child: RunRecord,
  answer: string,
  outcome?: Outcome,
  failed: readonly string[] = [],
): Part {
  const ms = tookMs(child);
  const { issue: _was, held: _held, failed: _failed, ...card } = p;
  const issue = outcome?.level === "warn" ? outcome.issue : undefined;
  return {
    ...card,
    state: child.state,
    summary: answer.slice(0, REPORT_CHARS),
    ...(ms !== undefined ? { ms } : {}),
    ...(child.end_reason ? { end_reason: child.end_reason } : {}),
    ...(issue === "no_answer" || issue === "actions_failed" ? { issue } : {}),
    ...(issue === "actions_failed" && failed.length ? { failed: [...failed] } : {}),
  };
}

/** The steps of a run that failed, as its chat titles them: what a card's "some actions failed" names. */
export function failedSteps(store: Store, run: RunRecord): string[] {
  const titles = store.messages
    .ofRun(run.thread_id, run.id)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "tool" && p.status === "error" ? [p.title || p.tool] : [])));
  return [...new Set(titles)].slice(0, 5).map((t) => t.slice(0, 200));
}

/** A run a limit cut short (its steps or its time): what it gave is a progress report, not a result. */
const cutShort = (run: Pick<RunRecord, "end_reason">): boolean =>
  run.end_reason === "step_limit" || run.end_reason === "deadline";

/** How a delegated run ended, for its caller: a run that ran out of steps or time did not finish. */
export const endedAs = (run: Pick<RunRecord, "state" | "end_reason">): string =>
  run.end_reason === "step_limit" ? "out_of_steps" : run.end_reason === "deadline" ? "out_of_time" : run.state;

/**
 * Said to the caller beside a delegated answer a limit cut short, so it never reads as the result, with the way to
 * go on in the same session.
 */
export const endNote = (
  run: Pick<RunRecord, "end_reason">,
  how: { session?: string | undefined; stopped?: string | undefined } = {},
): string => {
  if (!cutShort(run)) return "";
  const what = run.end_reason === "step_limit" ? "steps" : "time";
  const where = how.session ? `with session="${how.session}"` : "in its session";
  const next = how.stopped
    ? `APX stopped going on with it on its own: ${how.stopped}. Do not go on with it yourself: tell the owner in one line what is left and why it stopped; they go on with Continue on its notice in APX, or by telling you.`
    : `To go on, delegate only the rest ${where} (it keeps its context), without asking the owner while it is making progress; to drop it, tell the owner.`;
  return `It ran out of ${what} before finishing: this is a progress report, not its final result. What it says is left is not done; never record it as a verdict. ${next}\n`;
};

/** What a continuation asks the delegate whose turn a limit cut short. */
const continueText = (run: RunRecord) =>
  `APX stopped your last turn on this task before you finished (${run.end_reason === "step_limit" ? "it used all its steps" : (run.error ?? "it ran out of time").replace(/^Could not finish: /, "")}). Go on from where you stopped: do only what is left, without redoing what is done, then give your final answer.`;

/** A delegated run's answer for its caller (its last text, else why it has none) and how it went. */
export function resultOf(store: Store, run: RunRecord): { answer: string; outcome: Outcome } {
  const said = answered(store, run);
  return {
    answer: said ?? run.error ?? `(${run.state}, no answer)`,
    outcome: outcomeOf(run, Boolean(said), actionsOf(store, run)),
  };
}

/** How the caller hears of a delegated run that ended: who, where, how it ended and what APX recorded it doing. */
export function delegationResult(
  store: Store,
  child: RunRecord,
  stopped?: string,
  outcome?: Outcome,
): DelegationResult {
  const name =
    store.threads.context(child.thread_id).worker?.name ?? store.agents.get(child.agent_id)?.name ?? child.agent_id;
  const session = store.threads.get(child.thread_id)?.session;
  return {
    agent_id: child.agent_id,
    name,
    thread_id: child.thread_id,
    run_id: child.id,
    state: child.state,
    ...(child.end_reason ? { end_reason: child.end_reason } : {}),
    actions: actionsOf(store, child),
    ...(session ? { session } : {}),
    ...(stopped ? { stopped } : {}),
    ...(outcome && outcome.level !== "ok" ? { outcome: { level: outcome.level, why: outcome.why } } : {}),
  };
}

/** The calls with an effect APX recorded in a run, and how each ended ("show_widget ok", "message_contact error ×2"). */
export function actionsOf(store: Store, run: RunRecord): string[] {
  const counts = new Map<string, number>();
  const steps = store.runs.steps(run.id);
  // A call that failed and then worked when run again (a test red, then green) is done, not a failed action.
  const passedLater = (i: number) => {
    const sig = `${steps[i]?.tool}:${JSON.stringify(steps[i]?.args)}`;
    return steps.slice(i + 1).some((s) => s.state === "ok" && `${s.tool}:${JSON.stringify(s.args)}` === sig);
  };
  for (const [i, s] of steps.entries()) {
    if (s.effect === "none" || !["ok", "error", "unknown"].includes(s.state)) continue;
    if (s.state === "error" && passedLater(i)) continue;
    // A tool name can come from an MCP server: kept to a plain identifier.
    const key = `${s.tool.replace(/[^\w.-]/g, "").slice(0, 60)} ${s.state}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
}

/** APX's own account of what a delegated run did, beside the agent's words, so the caller need not check it again. */
export const actionsNote = (actions: readonly string[]) =>
  actions.length
    ? `APX recorded these actions in its run: ${actions.join(", ")}. The ok ones are done; do not check them again.`
    : "APX recorded no action with an effect in its run.";

/** A delegate does its own part and names who owns the rest (it cannot ask them): the caller asks. See DECISIONS.md#d-074 */
export const REDIRECT_NOTE =
  "If it names another agent for what is left, ask that agent yourself: delegate only the remaining part to them. Partial, with nothing waiting on the owner: delegate only what is left to the same agent, or do it.";

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "session";

/** A session of `parentId` by the name the caller gave (stored as a slug) or by id. */
export const sessionOf = (store: Store, parentId: string, ref: string): Thread | undefined =>
  store.threads.session(parentId, slug(ref)) ?? store.threads.session(parentId, ref);

/** A session the owner made theirs answers that it moved, and runs nothing more for its caller (DECISIONS.md#d-322). */
export function movedSession(store: Store, t: Thread): string | undefined {
  const to = store.threads.context(t.id).moved_to;
  return to
    ? `refused: session "${t.session ?? t.id}" moved: the owner made it a session of their own (${to}) and goes on there. Do not ask it again.`
    : undefined;
}

/** The caller's message holding a card: its answer spans messages when the owner wrote while it worked. */
const holding = (store: Store, run: RunRecord, match: (p: Part) => boolean): Message | undefined =>
  store.messages.ofRun(run.thread_id, run.id).find((m) => m.parts.some(match));

/** The caller's card for a delegated run (settled by now), to show again when its result arrives in a new turn. */
export function resultCard(store: Store, childRunId: string): Extract<Part, { type: "subthread" }> | undefined {
  const child = store.runs.get(childRunId);
  const parent = child?.parent_run_id ? store.runs.get(child.parent_run_id) : undefined;
  const card = (p: Part): p is Extract<Part, { type: "subthread" }> =>
    p.type === "subthread" && p.thread_id === child?.thread_id;
  return parent ? holding(store, parent, card)?.parts.find(card) : undefined;
}

export function createDelegations(deps: {
  store: Store;
  kick(threadId: string): void;
  /** Answers still being written, by run. */
  live: Map<string, Display>;
  /**
   * Hands the result to the caller's thread as a new input (engine/fanout.ts). `stopped`: why APX stopped going on with
   * a run a limit cut short, for the caller to tell the owner.
   */
  deliver(parent: RunRecord, child: RunRecord, stopped?: string): void;
  /** The engine's end of a run (its waiters, then this module's `childEnded`). */
  ended(run: RunRecord): void;
  /** A delegated run's first deadline in a thread, written to its row until its clock moves it. */
  windowMs(threadId: string): number;
  /** APX's home, never a session's folder; without it a session's folder keeps to its project. */
  home?: string | undefined;
  /** A run in a workflow's session ended (DECISIONS.md#d-273). */
  workflowEnded?(run: RunRecord): void;
  /**
   * Hands `framed` words to the running turn of `a.agent_id` in `a.thread_id` when its loop takes words mid-turn;
   * undefined when none can. A turn that ends before taking them runs `a` instead.
   */
  steer?(a: Admit, framed: string): RunRecord | undefined;
}) {
  const { store } = deps;
  /** Child run → the caller still waiting for it inside its turn. */
  const inline = new Map<string, { caller: string; resolve(run: RunRecord | undefined): void }>();

  // The last text is the answer; earlier ones are what it said before its tool calls.
  const answerOf = (run: RunRecord): string => resultOf(store, run).answer;
  /** How a delegated run went, for its card and its caller. */
  const outcomeFor = (run: RunRecord) => resultOf(store, run).outcome;

  /** Updates the sub-thread card in the caller's answer, through its live display when it is still being written. */
  function updateCard(
    parent: RunRecord,
    child: RunRecord,
    next: (p: Extract<Part, { type: "subthread" }>) => Part,
  ): void {
    const match = (p: Part) => p.type === "subthread" && p.thread_id === child.thread_id;
    const card = (p: Part): Part => (p.type === "subthread" ? next(p) : p);
    const display = deps.live.get(parent.id);
    const shown = display?.find(match);
    if (display && shown) {
      display.upsert(match, card(shown));
      return;
    }
    const msg = holding(store, parent, match);
    const index = msg?.parts.findIndex(match) ?? -1;
    const part = msg?.parts[index];
    if (!msg || !part) return;
    const parts = [...msg.parts];
    parts[index] = card(part);
    store.messages.setPart({ ...msg, parts }, index);
  }

  const settleCard = (parent: RunRecord, child: RunRecord, answer: string, outcome: Outcome) =>
    updateCard(parent, child, (p) => reportCard(p, child, answer, outcome, failedSteps(store, child)));

  /** Tells the owner, once per run, that the breaker holds a queued delegation; going on (or writing) starts it. */
  function holdQueued(parentThreadId: string, run: RunRecord, who: string): void {
    const seen = store.threads.context(parentThreadId).queue_held ?? [];
    if (seen.includes(run.id)) return;
    store.threads.mergeContext(parentThreadId, { queue_held: [...seen.slice(-20), run.id] });
    const notice = heldNotice(store, parentThreadId, who, (run.input?.text ?? "").slice(0, 120), run.agent_id);
    if (notice) store.messages.add({ thread_id: parentThreadId, author: { kind: "system" }, parts: [notice] });
  }

  /**
   * Starts the thread's queued delegations, oldest first, while it has free slots and the breaker lets them; one
   * whose caller is gone is canceled instead. Stopping the caller cancels them on its own (engine `cancel`).
   * Returns how many it started.
   */
  function release(parentThreadId: string): number {
    let started = 0;
    for (const next of store.runs.held(parentThreadId)) {
      if (store.runs.activeDelegations(parentThreadId) >= MAX_ACTIVE_DELEGATIONS) break;
      // Ending one below can release others first.
      if (store.runs.get(next.id)?.state !== "queued") continue;
      const caller = next.parent_run_id ? store.runs.get(next.parent_run_id) : undefined;
      if (!caller || !store.threads.get(parentThreadId)) {
        store.threads.patch(next.thread_id, { state: "canceled" });
        deps.ended(store.runs.setState(next, "canceled", "canceled before it started"));
        continue;
      }
      // Its turn counts against the breaker once it starts, so it is checked again now (DECISIONS.md#d-096).
      const who = store.threads.context(next.thread_id).worker?.name ?? store.agents.get(next.agent_id)?.name ?? "";
      // The owner's Continue click authorizes this one turn, even if a slot became free after the budget ran out.
      const authorized = next.input?.origin.kind === "user" && Boolean(next.input.continues);
      if (!authorized && tripped(store, parentThreadId)) {
        holdQueued(parentThreadId, next, who);
        continue;
      }
      if (!authorized && agentTripped(store, parentThreadId, next.agent_id, who)) {
        holdQueued(parentThreadId, next, who);
        continue;
      }
      // Its time to work starts now, not when it was queued.
      store.runs.setDeadline(next.id, new Date(Date.now() + deps.windowMs(next.thread_id)).toISOString());
      const run = store.runs.setState(next, "submitted");
      if (store.threads.get(next.thread_id)?.state !== "working")
        store.threads.patch(next.thread_id, { state: "submitted" });
      updateCard(caller, run, (p) => ({ ...p, state: "working" }));
      deps.kick(next.thread_id);
      started++;
    }
    return started;
  }

  /** A session opened under another hat (or none) stays apart: what it learned and may do was under that one. */
  const underSameHat = (parentId: string, hat: string | undefined) => hatsOver(store, parentId)[0]?.id === hat;

  /**
   * The latest session this caller has with an agent in this chat: asking it again goes on there, with the context it
   * built, instead of a new sub-thread per request. A worker's session, a task consult or an archived one is not reused.
   */
  function agentSession(parentId: string, agentId: string, callerId: string): Thread | undefined {
    const latest = store.threads.sessions(parentId).find((t) => {
      const ctx = store.threads.context(t.id);
      return (
        t.kind === "a2a" &&
        !t.archived &&
        !ctx.moved_to &&
        t.agent_ids[0] === agentId &&
        t.agent_ids.includes(callerId) &&
        !ctx.worker &&
        !ctx.consult &&
        underSameHat(parentId, ctx.hat)
      );
    });
    // One still at work keeps its task: a request made meanwhile opens another, so work asked in parallel stays parallel.
    return latest && !store.threads.busy([latest.id]) ? latest : undefined;
  }

  /**
   * The latest free session of a worker by this name that this caller keeps in this chat: a helper asked again goes on
   * there with its instructions, and a busy one stays apart. See DECISIONS.md#d-190
   */
  function workerSession(parentId: string, name: string, callerId: string): Thread | undefined {
    const latest = store.threads.sessions(parentId).find((t) => {
      const ctx = store.threads.context(t.id);
      const kept = ctx.worker;
      return (
        t.kind === "a2a" &&
        !t.archived &&
        !ctx.moved_to &&
        t.agent_ids[0] === callerId &&
        kept &&
        slug(kept.name) === slug(name) &&
        underSameHat(parentId, ctx.hat)
      );
    });
    return latest && !store.threads.busy([latest.id]) ? latest : undefined;
  }

  /** A free session name under `parentId`, from what the caller asked for (or the agent's name). */
  function sessionName(parentId: string, wanted: string): string {
    const base = slug(wanted);
    for (let n = 1; n < 100; n++) {
      const name = n === 1 ? base : `${base}-${n}`;
      if (!store.threads.session(parentId, name)) return name;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  /** Agents already involved from the top thread down to `threadId`, to refuse A→B→A cycles. */
  function chainAgents(threadId: string): string[] {
    const here = store.threads.get(threadId);
    return [...(here?.agent_ids ?? []), ...ancestors(store, threadId).flatMap((t) => t.agent_ids)];
  }

  /**
   * A delegation the breaker refused: the owner sees why with the ways to go on (a fresh budget or this round
   * released), and going on wakes the caller to ask again. One notice until then, however often it retries.
   */
  function holdDelegation(threadId: string, callerId: string, who: string, task: string): void {
    if (store.threads.context(threadId).kept === callerId) return;
    store.threads.mergeContext(threadId, { kept: callerId });
    const notice = heldNotice(store, threadId, who, task.slice(0, 120));
    if (notice) store.messages.add({ thread_id: threadId, author: { kind: "system" }, parts: [notice] });
  }

  const whoDid = (run: RunRecord) =>
    store.threads.context(run.thread_id).worker?.name ?? store.agents.get(run.agent_id)?.name ?? run.agent_id;

  /**
   * The parts APX started on its own in a row up to `run`, and the agent that asked for the work: an owner's Continue
   * starts the count over, and the first part (the delegation itself) is not one.
   */
  function autoParts(run: RunRecord): { count: number; origin: Extract<Origin, { kind: "agent" }> | undefined } {
    let count = 0;
    let counting = true;
    let origin: Extract<Origin, { kind: "agent" }> | undefined;
    for (let r: RunRecord | undefined = run, hops = 0; r && hops < 100; hops++) {
      const o = r.input?.origin;
      if (!origin && o?.kind === "agent") origin = o;
      if (!r.input?.continues) break;
      // A part APX started keeps the asking agent's origin; the owner's Continue is theirs.
      if (o?.kind !== "agent") counting = false;
      else if (counting) count++;
      r = store.runs.get(r.input.continues);
    }
    return { count, origin };
  }

  /**
   * A delegated run a limit cut short, with its caller not waiting for it: the same session goes on with its context,
   * as a supervisor would, while each part progresses (engine/progress.ts); the first part always goes on once, and
   * agents paused stop it. The new run reports to the same caller. `stopped`: why APX let the owner decide instead.
   */
  function continueCut(parent: RunRecord, child: RunRecord): { next: RunRecord } | { stopped: string } | undefined {
    if (!cutShort(child)) return undefined;
    const { count, origin } = autoParts(child);
    if (!origin) return undefined;
    const sub = store.threads.get(child.thread_id);
    const top = sub?.parent_id;
    if (!sub || !top || !store.threads.get(top)) return undefined;
    if (tripped(store, top) || agentTripped(store, top, child.agent_id, whoDid(child))) return undefined;
    if (count >= MAX_AUTO_PARTS) return { stopped: `APX already went on with it ${count} times on its own` };
    const before = child.input?.continues ? store.runs.steps(child.input.continues) : [];
    const why = count > 0 ? stalled(store.runs.steps(child.id), before) : undefined;
    if (why) return { stopped: why };
    const next = store.runs.create({
      thread_id: sub.id,
      agent_id: child.agent_id,
      trigger: "a2a",
      input: {
        origin,
        text: continueText(child),
        continues: child.id,
        ...(child.input?.task_independent ? { task_independent: true } : {}),
        ...(child.input?.hat_from ? { hat_from: child.input.hat_from } : {}),
      },
      parent_run_id: parent.id,
      depth: child.depth,
      deadline_at: new Date(Date.now() + deps.windowMs(sub.id)).toISOString(),
    });
    store.messages.add({
      thread_id: sub.id,
      author: { kind: "system" },
      parts: [
        {
          type: "notice",
          level: "info",
          code: "delegation.continued",
          text: "APX continued this session after a limit stopped it.",
        },
      ],
    });
    if (store.threads.get(sub.id)?.state !== "working") store.threads.patch(sub.id, { state: "submitted" });
    deps.kick(sub.id);
    return { next };
  }

  /**
   * The owner hears that a delegated run hit a limit: which agent, which limit, what it reported so far, and whether
   * APX went on with it, stopped because it looked stuck (with Continue on the notice), or its caller has the report.
   * Only a stop or a report to the caller reaches the tray and their channel: going on is APX's own business.
   */
  function limitNotice(
    parent: RunRecord,
    child: RunRecord,
    answer: string,
    how: "continued" | "stopped" | "returned",
  ): void {
    const who = whoDid(child);
    const sub = store.threads.get(child.thread_id);
    const caller = store.agents.get(parent.agent_id)?.name ?? parent.agent_id;
    const limit = child.end_reason === "step_limit" ? "steps" : "time";
    const task = (resultCard(store, child.id)?.title ?? sub?.title ?? "").slice(0, 120);
    const sofar = soFar(answer);
    const text =
      how === "continued"
        ? `${who} hit the ${limit === "steps" ? "step" : "time"} limit on “${task}” and keeps going in the same conversation, since it is making progress. So far: ${sofar}`
        : how === "stopped"
          ? `${who} ran out of ${limit} on “${task}” and its last part made no progress, so APX did not go on by itself. Continue if it should. So far: ${sofar}`
          : `${who} ran out of ${limit} on “${task}”. ${caller} has its report and decides how to go on. So far: ${sofar}`;
    store.messages.add({
      thread_id: parent.thread_id,
      author: { kind: "system" },
      parts: [
        {
          type: "notice",
          level: how === "continued" ? "info" : "warn",
          code: "delegation.limit",
          text,
          vars: {
            variant: `${how}${limit === "steps" ? "Steps" : "Time"}`,
            who,
            task,
            caller,
            sofar,
            subthread: child.thread_id,
          },
        },
      ],
    });
    if (how === "continued") return;
    store.notifications.add({
      kind: "agent",
      level: "warn",
      title: who,
      body: text,
      thread_id: parent.thread_id,
      ref: child.thread_id,
    });
  }

  /**
   * Every check of a delegation, then its session and run (not started yet): a refusal, words handed to a session
   * already at work (`sent`), or what was opened. `wf`: a workflow's step, which opens its own session, shows no card
   * of its own and never queues (the workflow keeps its own cap).
   */
  function open(from: Caller, req: DelegateTo, task: string, wf?: WorkflowMark): Opened | { sent: string } | string {
    const parentThread = store.threads.get(from.run.thread_id);
    if (!parentThread) return "refused: the thread is gone";
    if (parentThread.kind === "a2a" || ancestors(store, parentThread.id).length >= MAX_DEPTH)
      return "refused: you are answering another agent, so you do it yourself and ask no one else.";
    // Sessions are stored under a slug of the name the caller gave: look them up the same way (or by id).
    // One conversation per teammate: a new name for an agent that already has a free session here goes on there.
    const own = wf
      ? undefined
      : req.worker
        ? workerSession(parentThread.id, req.worker.name, from.agent.id)
        : req.agent
          ? agentSession(parentThread.id, req.agent.id, from.agent.id)
          : undefined;
    let existing = req.session ? (sessionOf(store, parentThread.id, req.session) ?? own) : own;
    const gone = existing && movedSession(store, existing);
    if (gone) return gone;
    const kept = existing ? store.threads.context(existing.id).worker : undefined;
    if (existing && req.worker && !kept)
      return `refused: session "${existing.session ?? existing.id}" is with an agent, not a worker; name a new session.`;
    const worker = kept ?? (existing ? undefined : req.worker);
    if (worker && req.agent) return "refused: give an agent or a worker, not both.";
    // A worker is the caller itself, under the worker's instructions: no self or cycle check applies.
    const toId = worker ? from.agent.id : (existing?.agent_ids[0] ?? req.agent?.id);
    if (existing && req.agent && req.agent.id !== toId)
      return `refused: session "${existing.session ?? existing.id}" is with another agent; leave agent out to continue it, or name a new session.`;
    const to = toId ? store.agents.get(toId) : undefined;
    if (!to)
      return req.session
        ? `refused: no session "${req.session}" in this thread; give an agent to start one (see list_sessions).`
        : "refused: say which agent to ask, or describe a worker.";
    if (!worker && to.id === from.agent.id)
      return "refused: you cannot delegate to yourself; complete this task directly with your own tools.";
    if (!worker && chainAgents(parentThread.id).includes(to.id))
      return `refused: ${to.name} is already part of this delegation chain (cycle).`;
    // A session asked to work in another project, folder or write policy is left as it was, and a new one with the
    // same agent opens there instead of a refusal (DECISIONS.md#d-106).
    let moved: string | undefined;
    if (existing && req.project && existing.project_id !== req.project) {
      moved = existing.session ?? existing.id;
      existing = undefined;
    }
    // The project named, else this chat's, else the agent's own: its folder is where the session reads and works.
    const projectId = existing
      ? existing.project_id
      : // A project's agent works in its own project, wherever it is asked from (asked in one of its project's
        // subprojects, in that one); a worker or a global agent in the chat's.
        (req.project ??
        (worker || worksIn(store.projects, to.project_id, parentThread.project_id)
          ? parentThread.project_id
          : to.project_id));
    const dispatched = store.threads.context(parentThread.id).task_dispatches;
    const assigned =
      !worker && !req.independent && dispatched && runLineage(store, from.run).includes(dispatched.run)
        ? dispatched.tasks.find((t) => t.agent === to.id && t.project === projectId)
        : undefined;
    if (assigned)
      return `refused: ${to.name} already received task ${assigned.task} in this turn. Its task session is the executor; do not open a duplicate delegation. Use task_get for its existing sessions and report, not another executor. Only for a genuinely different goal, set independent=true and explain the separate outcome in task; never use it to retry this work.`;
    const found = workspaceOf(store, from.agent, worker ? from.agent : to, parentThread, projectId, req, deps.home);
    if (typeof found === "string") return found;
    const place = found && { cwd: found.cwd, write: found.write };
    if (existing && place && (existing.cwd !== place.cwd || existing.write !== place.write)) {
      // Same project, another folder or policy: a free session takes it and keeps its context; a busy one is left.
      if (store.threads.busy([existing.id])) {
        moved = existing.session ?? existing.id;
        existing = undefined;
      } else existing = store.threads.workIn(existing.id, place);
    } else if (existing && !place && existing.write === "read-only" && !store.threads.busy([existing.id])) {
      // A consult opened read-only does not keep a later "go on" that says nothing about writing from doing the work:
      // it goes back to what caller, callee and project allow. See HISTORY.md#read-only-continuation
      const lifted = workspaceOf(
        store,
        from.agent,
        worker ? from.agent : to,
        parentThread,
        existing.project_id ?? undefined,
        {
          write: "auto",
        },
      );
      if (typeof lifted === "object" && lifted.write !== "read-only")
        existing = store.threads.workIn(existing.id, { cwd: existing.cwd ?? lifted.cwd, write: lifted.write });
    }
    const paused = tripped(store, parentThread.id);
    if (paused) {
      tellStuck(store, parentThread.id);
      holdDelegation(parentThread.id, from.agent.id, worker?.name ?? to.name, task);
      return `refused: ${paused}. Tell the owner what you were about to delegate; if they let agents go on you get a new turn, and you delegate it again then.`;
    }
    // Past its own budget only this agent waits: the caller picks another or tells the owner (no hold, no notice).
    const spentOwn = agentTripped(store, parentThread.id, to.id, worker?.name ?? to.name);
    if (spentOwn)
      return `refused: ${spentOwn}. Give this work to another agent (list_agents shows what each has left), or tell the owner.`;
    // A session still at work on an earlier ask takes the caller's newer words at its next step, as the owner's Enter
    // does: a pause or a change of plan must not wait behind the turn it is about. Two tasks in one fan-out still
    // queue (DECISIONS.md#d-222).
    const atWork = existing
      ? store.runs.list(existing.id, 5).find((r) => r.state === "working" && r.agent_id === to.id)
      : undefined;
    if (existing && atWork && !wf && atWork.parent_run_id !== from.run.id) {
      const origin = {
        kind: "agent" as const,
        id: from.agent.id,
        name: from.agent.name,
        thread_id: parentThread.id,
        run_id: from.run.id,
      };
      const into = deps.steer?.(
        {
          thread_id: existing.id,
          agent_id: to.id,
          trigger: "a2a",
          origin,
          text: task,
          parent_run_id: from.run.id,
          depth: from.run.depth + 1,
        },
        teamAddsMidTurn(from.agent.name, task),
      );
      if (into) {
        store.messages.add({
          thread_id: existing.id,
          author: { kind: "agent", id: from.agent.id },
          parts: [{ type: "text", text: req.question ?? task }],
        });
        if (req.question) {
          store.threads.patch(existing.id, {
            title: `${from.agent.name} → ${worker?.name ?? to.name}: ${req.question.slice(0, 60)}`,
          });
          from.display?.upsert((p) => p.type === "subthread" && p.thread_id === existing.id, {
            type: "subthread",
            thread_id: existing.id,
            agent_id: to.id,
            title: req.question.slice(0, 2000),
            question: req.question.slice(0, 2000),
            state: atWork.state,
          });
        }
        const name = existing.session ?? existing.id;
        return {
          sent: `sent: ${worker?.name ?? to.name} was still working in session "${name}" and takes this at its next step, inside that turn. Its answer comes back like the earlier one: do not delegate it again or wait for it; tell the owner and go on.`,
        };
      }
    }
    // Past the cap it waits in a durable queue rather than being refused: a refusal was easy to drop. See DECISIONS.md#d-096
    const queued = !wf && store.runs.activeDelegations(parentThread.id) >= MAX_ACTIVE_DELEGATIONS;
    if (!wf && from.display) deps.live.set(from.run.id, from.display);
    const who = worker?.name ?? to.name;
    const name = existing?.session ?? sessionName(parentThread.id, moved ? who : (req.session ?? who));
    let sub = existing;
    if (!sub) {
      sub = store.threads.create({
        kind: "a2a",
        title: `${from.agent.name} → ${who}: ${(req.question ?? task).slice(0, 60)}`,
        agent_ids: worker ? [to.id] : [to.id, from.agent.id],
        project_id: projectId,
        parent_id: parentThread.id,
        session: name,
        ...(place ?? {}),
      });
      if (worker) store.threads.mergeContext(sub.id, { worker });
      if (wf) store.threads.mergeContext(sub.id, { workflow: wf });
    } else {
      // A session asked again reads as its latest request in the lists, not the first one it was opened for.
      store.threads.patch(sub.id, { title: `${from.agent.name} → ${who}: ${(req.question ?? task).slice(0, 60)}` });
    }
    const held = passHat(store, parentThread.id, sub.id, from.agent.id, from.run.id);
    store.messages.add({
      thread_id: sub.id,
      author: { kind: "agent", id: from.agent.id },
      parts: [{ type: "text", text: req.question ?? task }],
    });
    const subId = sub.id;
    if (!wf)
      from.display?.upsert((p) => p.type === "subthread" && p.thread_id === subId, {
        type: "subthread",
        thread_id: sub.id,
        agent_id: to.id,
        title: req.question?.slice(0, 2000) ?? task.slice(0, 120),
        ...(req.question ? { question: req.question.slice(0, 2000) } : {}),
        state: queued ? "queued" : "working",
        ...(worker ? { worker: worker.name } : {}),
      });
    const child = store.runs.create({
      thread_id: sub.id,
      agent_id: to.id,
      trigger: "a2a",
      input: {
        origin: {
          kind: "agent",
          id: from.agent.id,
          name: from.agent.name,
          thread_id: parentThread.id,
          run_id: from.run.id,
        },
        text: task,
        ...(req.independent ? { task_independent: true } : {}),
        ...(held.length ? { hat_from: held } : {}),
      },
      parent_run_id: from.run.id,
      depth: from.run.depth + 1,
      deadline_at: new Date(Date.now() + deps.windowMs(sub.id)).toISOString(),
      ...(queued ? { state: "queued" as const } : {}),
    });
    const at = `${
      place
        ? `\nIt works in ${place.cwd}${found?.where ? ` (${found.where})` : ""}, writes: ${place.write}${req.write && req.write !== place.write ? ` (${req.write} would go further than you may)` : ""}.`
        : ""
    }${moved ? `\nSession "${moved}" works elsewhere, so this is a new session "${name}" without its context: continue it with session="${name}".` : ""}`;
    return { sub, child, name, who, at, queued };
  }

  return {
    open,

    async delegate(from: Caller, req: DelegateTo, task: string, waitMs: number, signal?: AbortSignal): Promise<string> {
      const opened = open(from, req, task);
      if (typeof opened === "string") return opened;
      if ("sent" in opened) return opened.sent;
      const { sub, child, name, who, at, queued } = opened;
      if (queued) {
        // A session still answering an earlier task keeps showing that it works.
        if (store.threads.get(sub.id)?.state !== "working") store.threads.patch(sub.id, { state: "queued" });
        return `queued: ${MAX_ACTIVE_DELEGATIONS} delegations are running from this thread; ${who} starts this one (session "${name}") when one finishes. Its result comes back like the others: do not delegate it again.${at}`;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Past wait_s, or once the call is stopped (the owner's "send now"), the answer comes in a new turn instead:
      // a wait left behind would swallow it while the turn goes on.
      let letGo = () => {};
      const done = new Promise<RunRecord | undefined>((resolve) => {
        letGo = () => {
          inline.delete(child.id);
          resolve(undefined);
        };
        inline.set(child.id, { caller: from.run.id, resolve });
        timer = setTimeout(letGo, waitMs);
      });
      if (signal?.aborted) letGo();
      signal?.addEventListener("abort", letGo, { once: true });
      deps.kick(sub.id);
      const quick = await done;
      clearTimeout(timer);
      signal?.removeEventListener("abort", letGo);
      inline.delete(child.id);
      const resume = `(session "${name}": delegate with session="${name}" to continue it with ${who}, who keeps the context)`;
      if (quick && TERMINAL.has(quick.state))
        return `${agentReply(who, withFilesNote(store, quick, answerOf(quick)), endedAs(quick))}\n${endNote(quick, { session: name })}${outcomeNote(outcomeFor(quick))}${actionsNote(actionsOf(store, quick))}\n${REDIRECT_NOTE}\n${resume}${at}`;
      return `${who} keeps working in session "${name}". You will get the result in a new turn: do not wait or ask for its status; tell the owner and go on.${at}`;
    },

    /**
     * A run in a sub-thread ended: a slot may be free, whether or not a delegation started it. A delegated one has
     * its card settled, then its answer goes to the waiting caller or is delivered later.
     */
    childEnded(child: RunRecord): void {
      const from = TERMINAL.has(child.state) ? store.threads.get(child.thread_id)?.parent_id : undefined;
      // A workflow's step reports to its workflow, which shows it on its own card (DECISIONS.md#d-273).
      if (store.threads.context(child.thread_id).workflow) {
        if (TERMINAL.has(child.state)) deps.workflowEnded?.(child);
        if (from) release(from);
        return;
      }
      const parent = child.parent_run_id ? store.runs.get(child.parent_run_id) : undefined;
      if (!parent) {
        if (from) release(from);
        return;
      }
      const waiting = inline.get(child.id);
      // Cut off by APX shutting down: it resumes on the next boot and reports then. A caller still waiting is let go.
      if (!TERMINAL.has(child.state)) {
        inline.delete(child.id);
        waiting?.resolve(child);
        return;
      }
      const answer = answerOf(child);
      const outcome = outcomeFor(child);
      // A caller still waiting decides itself; otherwise a run a limit cut short goes on while it progresses (DECISIONS.md#d-116).
      const cut = waiting ? undefined : continueCut(parent, child);
      const next = cut && "next" in cut ? cut.next : undefined;
      const stopped = cut && "stopped" in cut ? cut.stopped : undefined;
      if (next) updateCard(parent, child, ({ end_reason: _cut, ...p }) => ({ ...p, state: "working" }));
      else settleCard(parent, child, answer, outcome);
      // A caller still waiting tells the owner in the answer it is writing; a later result may reach nobody watching.
      // An owner's session tells its opener itself, with no turn there to decide (DECISIONS.md#d-322).
      if (!waiting && cutShort(child) && !isOwnersSession(store, child.thread_id))
        limitNotice(parent, child, answer, next ? "continued" : stopped ? "stopped" : "returned");
      if (from) release(from);
      if (waiting) {
        inline.delete(child.id);
        waiting.resolve(child);
        return;
      }
      // A cascade cancel is the owner's decision: it wakes nobody.
      if (!next && child.state !== "canceled") deps.deliver(parent, child, stopped);
    },

    release,

    /** Settles a card again from its run that already ended: the caller's answer was still being written then. */
    settle(parent: RunRecord, child: RunRecord): void {
      settleCard(parent, child, answerOf(child), outcomeFor(child));
    },

    /** Shows on a delegated run's card that its answer waits for the others asked with it, or (none) no longer. */
    mark(parent: RunRecord, child: RunRecord, held?: { got: number; of: number }): void {
      updateCard(parent, child, ({ held: _was, ...p }) => (held ? { ...p, held } : p));
    },

    /** The caller's turn ended while it was still waiting: its children report back later as new inputs. */
    callerEnded(callerRunId: string): void {
      // Let go of each wait, so its timer is cleared too.
      for (const [child, w] of inline)
        if (w.caller === callerRunId) {
          inline.delete(child);
          w.resolve(undefined);
        }
    },
  };
}
