// What the executor is given and the helpers its calls share: running a tool or a command, and what the model reads
// back when the owner has not said yes.
import type { MethodName, Params, Result, Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { type Asked, HELD_ANSWER } from "../domain/inputs.ts";
import type { JobRecord } from "../domain/jobs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import { authorize, type Decision, modeOf } from "../tools/policy.ts";
import type { CheckContext, Tool, ToolContext } from "../tools/types.ts";
import type { AuxJudge } from "./auto-judge.ts";
import type { Display } from "./display.ts";
import type { Inputs } from "./inputs.ts";
import type { Jobs } from "./jobs.ts";
import type { Permissions } from "./permissions.ts";

export type ExecutorOptions = {
  store: Store;
  /** Clock for tool durations, independent of persisted wall-clock timestamps. */
  now?: () => number;
  inputs: Inputs;
  tools: Tool[];
  /** Tools that join on first use (MCP's): tool_run names one, and grant_tool may grant one. */
  late?: () => Promise<Tool[]>;
  agent: AgentRecord;
  thread: Thread;
  run: () => RunRecord;
  display: Display;
  signal: AbortSignal;
  /** Whether untrusted text is already in the context when the turn starts (history or the input itself). */
  untrusted: boolean;
  /** The turn starts with nothing but the owner's words and APX's own (owner-only.ts); unset, it does not. */
  onlyOwner?: boolean | undefined;
  /** The thread's runs in the model's projected history, and this one (ToolContext.inView). */
  inView?: ReadonlySet<string>;
  /** The harness running the turn reaches tools over a deadline-bound call (Claude Code, Codex). */
  external: () => boolean;
  call<M extends MethodName>(
    method: M,
    params: Params<M>,
    as: { run: RunRecord; callId: string; owner?: boolean },
  ): Promise<Result<M>>;
  delegate: ToolContext["delegate"];
  workflow?: ToolContext["workflow"];
  jobs: Jobs;
  /** Work in progress the turn waits on: its idle deadline is held until the returned function is called. */
  busy?: (() => () => void) | undefined;
  /** APX's own port: a command that reaches it always asks. */
  apxPort: () => number;
  /** Where an outside agent works (harnessDir): its tools are checked against this folder. */
  workDir: string;
  /** The chat's temp folder: a deletion there is the agent's own scratch work. */
  scratchDir?: string | undefined;
  /** The auxiliary model's one-shot answer: whether a deletion in Auto runs without a card (DECISIONS.md#d-281). */
  judge?: AuxJudge | undefined;
  /** How the agent acts and how far its files reach: asked for each call, never worked out here. */
  permissions: Permissions;
};

/** Longest the check of where a call acts may take: past it the owner's card is shown as before. */
const HERE_CHECK_MS = 5000;
/** How much of a call the confirmation card shows: the owner must see everything they approve. */
const CONFIRM_DETAIL_CHARS = 20_000;
/** A foreground command's output handed back to the model (the rest stays in the job's file). */
const FOREGROUND_OUTPUT_CHARS = 60_000;

/**
 * A command as a terminal job of this run, stopped at its timeout. Foreground: waits, and also stops when the turn
 * stops; background: returns at once.
 */
export async function runCommand(
  o: ExecutorOptions,
  c: { command: string; cwd: string; background: boolean; timeoutMs: number },
  run: RunRecord,
): Promise<{ job: JobRecord; output: string }> {
  const { job, done } = o.jobs.start({
    command: c.command,
    cwd: c.cwd,
    thread_id: o.thread.id,
    run_id: run.id,
    agent_id: o.agent.id,
    background: c.background,
  });
  if (c.background) {
    // A background job outlives the turn, not its deadline (rule 9).
    const timer = setTimeout(() => o.jobs.cancel(job.id), c.timeoutMs);
    timer.unref();
    const clear = () => clearTimeout(timer);
    done.then(clear, clear);
    return { job, output: "" };
  }
  const stop = () => o.jobs.cancel(job.id);
  const timer = setTimeout(stop, c.timeoutMs);
  // A long command (a render, a build) is the turn at work, bounded by its own timeout (DECISIONS.md#d-105).
  const idle = o.busy?.();
  o.signal.addEventListener("abort", stop, { once: true });
  try {
    const ended = await done;
    return { job: ended, output: o.jobs.read(job.id, undefined, FOREGROUND_OUTPUT_CHARS).output };
  } finally {
    clearTimeout(timer);
    idle?.();
    o.signal.removeEventListener("abort", stop);
  }
}

/** Runs a tool with its own deadline; a canceled turn stops waiting for it. */
export async function runTool(
  tool: Tool,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ ok: boolean; text: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${tool.name} took longer than ${tool.deadlineMs / 1000}s`)),
      tool.deadlineMs,
    );
    if (ctx.signal.aborted) reject(ctx.signal.reason);
    ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason), { once: true });
  });
  limit.catch(() => {});
  try {
    return { ok: true, text: await Promise.race([tool.run(args, ctx), limit]) };
  } catch (err) {
    return { ok: false, text: failure(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** A tool's failure as the model reads it: a method's own code and message, or the error's. */
export function failure(err: unknown): string {
  const shape = (err as { shape?: { code: string; message: string } }).shape;
  return shape ? `${shape.code}: ${shape.message}` : errorMessage(err);
}

/** The tool's own pre-check (the task exists, the column is real): why the call cannot run, or undefined. */
export async function precheck(
  tool: Tool,
  args: Record<string, unknown>,
  ctx: CheckContext,
): Promise<string | undefined> {
  try {
    await tool.check?.(args, ctx);
    return undefined;
  } catch (err) {
    return failure(err);
  }
}

/**
 * In Auto, a call that acts only on a page this computer serves runs unasked: no more than a command the agent may
 * already run there. The node checks the page again as it acts (DECISIONS.md#d-212).
 */
export async function onThisComputer(
  tool: Tool,
  args: Record<string, unknown>,
  agent: AgentRecord,
  untrusted: boolean,
  asked: Decision,
  signal: AbortSignal,
  call: ToolContext["call"],
): Promise<Decision | undefined> {
  if (asked.kind !== "confirm" || modeOf(agent) !== "auto" || tool.confirm(args) !== "untrusted") return undefined;
  const stop = AbortSignal.any([signal, AbortSignal.timeout(HERE_CHECK_MS)]);
  if (!tool.onThisComputer || stop.aborted) return undefined;
  const local = await Promise.race([
    tool.onThisComputer(args, { agent, call }).catch(() => false),
    new Promise<false>((resolve) => stop.addEventListener("abort", () => resolve(false), { once: true })),
  ]);
  const here = local ? authorize(tool, args, agent, untrusted, "never") : undefined;
  return here?.kind === "allow" ? here : undefined;
}

/** A tool's own words for its call, for the judge; a tool that cannot say them yet leaves only the arguments. */
export function tryExplain(tool: Tool, args: Record<string, unknown>): string | undefined {
  try {
    return tool.explain?.(args);
  } catch {
    return undefined;
  }
}

/** What the agent said just before a call: its reason, as the owner reads it on a deletion card (D-266). */
export function lastWords(display: Display): string | undefined {
  const text = display.message.parts.findLast((p) => p.type === "text");
  return text?.type === "text" ? text.text.slice(-400) : undefined;
}

/** The call's arguments for the confirmation card, whole. */
export function describe(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join("\n")
    .slice(0, CONFIRM_DETAIL_CHARS);
}

/** What the model reads when the owner has not said yes: still waiting, or declined (or never answered). */
export function unanswered(answer: Asked): { card: string; text: string } | undefined {
  if (answer.held) return { card: "waiting for the task", text: HELD_ANSWER };
  if (answer.state === "pending")
    return {
      card: "waiting for the owner",
      text: "not run yet: the owner has not answered. The request stays open in the chat; if they approve it, a new turn tells you and the same call then runs without asking. End this turn now: say briefly what you are waiting for and do not go on with work that depends on it.",
    };
  if (answer.state === "approved") return undefined;
  const why = answer.state === "denied" ? "the owner declined" : "the owner did not answer in time";
  return {
    card: why,
    text: `not run: ${why}${answer.answer ? ` (their note: ${answer.answer})` : ""}. Do not retry it; tell the owner or continue without it.`,
  };
}
