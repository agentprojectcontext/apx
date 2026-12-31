import type { FileChange, MethodName, Params, Part, Result, Thread, WritePolicy } from "@apx/protocol";
import { z } from "zod";
import type { AgentRecord } from "../domain/agents.ts";
import type { ApprovalTarget } from "../domain/approvals.ts";
import type { Asked, InputRecord } from "../domain/inputs.ts";
import type { JobRecord } from "../domain/jobs.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { OwnerAsked } from "../domain/separate-work.ts";
import type { Worker } from "../domain/threads.ts";
import type { WorkflowAsk } from "../domain/workflow-plan.ts";
import type { ToolSpec } from "../providers/types.ts";
import type { Deletion } from "./command-deletions.ts";
import type { FolderThread } from "./folders.ts";

/**
 * What a call may change. Decides recovery after a crash (a `none` call can simply be dropped; anything else is
 * reported as "effect unknown") and, with `confirm`, which calls wait for the owner.
 */
export type Effect = "none" | "local" | "external" | "message";

/**
 * When a call waits for the owner's yes: `never`; `untrusted` = only while untrusted content (web, other agents,
 * channel messages) is in the turn's context; `ask` = unless the agent's mode lets it (DECISIONS.md#d-106); `always` =
 * outside total.
 */
export type Confirm = "never" | "untrusted" | "ask" | "always";
/** `url_data`: the URL carries values (a query) that outside content could have put there to send away. */
export type UntrustedWhy = "url_data" | "browser_steps" | "mcp_outside";
/** How a call keeps its card where the mode would skip it (Tool.keepsCard). */
export type KeepsCard = "card" | "grant";

/**
 * Thrown by a tool whose call ran but did not do what it was for (a command that exited non-zero): the model reads
 * the message as the result, and the step is recorded as an error, not as done.
 */
export class ToolFailed extends Error {}

/** The thread a tool call runs in, with how far its agent reaches: made only by engine/permissions.ts. */
export type ScopedThread = Thread & FolderThread;

export type ToolContext = {
  /** The executing call, for associating generated media with its inline slot. */
  callId?: string;
  agent: AgentRecord;
  thread: ScopedThread;
  run: RunRecord;
  signal: AbortSignal;
  /** Whether outside content (web, another agent, a message) is in this turn's context right now. */
  untrusted(): boolean;
  /** Whether this very turn read any of it, whatever the chat had before. */
  readOutside(): boolean;
  /** Whether nothing but the owner's words and APX's own is in this turn's context (engine/owner-only.ts). */
  onlyOwner?(): boolean;
  /** The owner said yes to this very call on its card, not a mode, a rule or Auto's judge. */
  approved?(): boolean;
  /** Whether the owner asked for what this call does, when the tool needs them to (Tool.asksFor). */
  asked?: OwnerAsked | undefined;
  /** This thread's runs already in the model's view (projected history and this run): search skips what it sees. */
  inView?(): ReadonlySet<string>;
  /** The owner-approvable tools of this turn (MCP), by name: what an agent may hand to another one. */
  approvalFor?(name: string): ApprovalTarget | undefined;
  approvalTools?(): string[];
  /** Whether this agent may run that tool without asking the owner: only such a tool can be handed on. */
  usesFreely?(name: string): boolean;
  /** An image the model looks at with this call's result (a picture of the screen); only native turns carry it. */
  see?(image: { media_id: string; mime: string }): void;
  /** Adds or replaces a part of the answer the owner sees (tool card, browser card, widget, sub-thread). */
  upsertPart(match: (p: Part) => boolean, part: Part, opts?: { last?: boolean }): void;
  /**
   * The call runs unasked because its target is on this computer (Tool.onThisComputer): the node must check it still
   * is when it acts (DECISIONS.md#d-212).
   */
  onThisComputer?: true;
  /** A protocol method through the router, as this agent: the same door every client uses. */
  call<M extends MethodName>(method: M, params: Params<M>): Promise<Result<M>>;
  /**
   * The same, for the owner: only a tool that always needs the owner's OK has it, and only once they approved this
   * call (its card or their grant), or where its agent's mode or rule lets it run unasked and the tool keeps no card
   * (DECISIONS.md#d-143). An owner-only method, like copying their browser's session, then runs as their own act.
   */
  callAsOwner?<M extends MethodName>(method: M, params: Params<M>): Promise<Result<M>>;
  /** Hands a task to another agent or a worker (a new session, or one to continue): the one a2a path. */
  delegate(
    to: {
      agent?: AgentRecord | undefined;
      session?: string | undefined;
      /** The owner's card label, separate from the delegated instructions. */
      question?: string | undefined;
      worker?: Worker | undefined;
      project?: string | undefined;
      folder?: string | undefined;
      write?: WritePolicy | undefined;
      independent?: boolean | undefined;
    },
    task: string,
    waitMs: number,
    /** The call's own signal: once it aborts, the caller stops waiting and the answer comes in a new turn. */
    signal?: AbortSignal,
  ): Promise<string>;
  /** Starts a workflow, or resumes one, and waits up to `waitMs` for its result (DECISIONS.md#d-273). */
  workflow?(w: WorkflowAsk, waitMs: number, signal?: AbortSignal): Promise<string>;
  /**
   * Asks the owner and waits (durably) for the answer; the same machine confirmations use. Unless the agent can
   * continue without it, the question stays open after the turn stops waiting and its answer wakes the agent.
   * `appOnly`: answered only in the app, never from a channel (DECISIONS.md#d-144).
   */
  askOwner(
    prompt: string,
    options?: string[],
    canContinue?: boolean,
    multi?: boolean,
    appOnly?: boolean,
  ): Promise<Asked>;
  /**
   * Asks the owner for a grant on a card, whatever the agent's mode (a power, not a call: total does not skip it), and
   * waits; undefined once the owner said yes, else the text to answer with. A grant already given answers at once.
   */
  requestGrant(prompt: string, approval: ApprovalTarget): Promise<string | undefined>;
  /**
   * A sign-in card, in the app only and with no free text (a password typed there would reach the agent): with `login`
   * the owner types a username and password, which go to the core and never to the agent (DECISIONS.md#d-264); without
   * it they pick one of `options`. Waits as askOwner does, without staying open.
   */
  askSignIn(
    prompt: string,
    login: { origin: string; kind: "username" | "password" } | undefined,
    options?: string[],
  ): Promise<Asked>;
  /**
   * Asks the owner into a tab, on a card they enter it from (DECISIONS.md#d-348). It stays open after the turn stops
   * waiting, as a question does: their answer then wakes the agent.
   */
  askInTab(prompt: string, tab: NonNullable<Extract<Part, { type: "input" }>["tab"]>): Promise<Asked>;
  /** Puts one concrete action to the owner as a card to accept or decline, and waits as askOwner does. */
  proposeAction(action: string, canContinue?: boolean): Promise<Asked>;
  /** Takes back this agent's own open question: it ends `withdrawn` and the owner is not told anything new. */
  withdrawQuestion(inputId: string): InputRecord;
  /** Runs a shell command as a terminal job of this run: waits for it (up to timeoutMs) unless `background`. */
  runCommand(o: { command: string; cwd: string; background: boolean; timeoutMs: number }): Promise<{
    job: JobRecord;
    output: string;
  }>;
};

/** Something only the owner asks for: what it is, in a line, and whether the agent says they did. */
export type AskedFor = { act: string; claimed: boolean };

/** What a tool's pre-check may look at: who calls, from which chat. */
export type CheckContext = Pick<ToolContext, "agent" | "thread"> & {
  signal?: AbortSignal;
  /** The turn the call is in, when the executor asks. */
  run?: ToolContext["run"] | undefined;
  onlyOwner?: ToolContext["onlyOwner"];
  asked?: ToolContext["asked"];
};

export type Tool = {
  approval?: ApprovalTarget;
  approvalForCall?:
    | ((
        args: Record<string, unknown>,
        ctx: Pick<ToolContext, "agent" | "thread" | "run" | "call">,
      ) => Promise<ApprovalTarget>)
    | undefined;
  /** Review requires the complete app card, not a shortened channel message. */
  appOnly?: true;
  name: string;
  description: string;
  /** JSON Schema of the arguments, derived from the zod schema. */
  parameters: object;
  effect: Effect;
  /**
   * Fixed, or decided per call from the arguments (a shell command that only reads vs one that deletes) and, given
   * `ctx`, from where it runs (a restore that only brings deleted files back deletes nothing).
   */
  confirm(args: Record<string, unknown>, ctx?: CheckContext): Confirm;
  /** Why an `untrusted` call waits, when the tool knows better than "outside content is in this turn". */
  untrustedWhy?: UntrustedWhy | undefined;
  /**
   * The call acts only on this computer (a page its own dev server serves), as the node reports it now: an
   * `untrusted` level is then `never`, and the call runs with `onThisComputer` (DECISIONS.md#d-212).
   */
  onThisComputer?:
    | ((args: Record<string, unknown>, ctx: Pick<ToolContext, "agent" | "call">) => Promise<boolean>)
    | undefined;
  /** Longest the call may take before it is cut (the turn goes on with an error result). */
  deadlineMs: number;
  /** What the model reads after "stopped part way" when the owner's "send now" cuts this call (DECISIONS.md#d-186). */
  cut?: string | undefined;
  /**
   * The result only shows the owner's own folder (a file, a command that only reads): still framed as data, but it
   * does not count as outside content for confirmations.
   */
  local?: ((args: Record<string, unknown>) => boolean) | undefined;
  /** This call only reads, on this machine (a shell command of known readers): its risk is read (DECISIONS.md#d-098). */
  reads?: ((args: Record<string, unknown>) => boolean) | undefined;
  /** This call changes only the chat's temp folder, nothing of the owner's: no mode asks for it (DECISIONS.md#d-115). */
  scratch?: ((args: Record<string, unknown>) => boolean) | undefined;
  /**
   * It writes files or runs commands in the folder the agent works in: what auto mode lets run without asking (accept
   * edits, only files), short of what always asks.
   */
  workspace?: true | undefined;
  /** A node capability it needs ("location"): offered only while a node lending it is connected. */
  needsCap?: string | undefined;
  /** Offered in a thread only when this says so (an account connected and on in the thread's project). */
  when?: ((thread: Thread) => boolean) | undefined;
  /**
   * Cheap checks of the parsed arguments against APX's own state (the task exists, the column is real), run before
   * the owner is asked: nobody approves a call that could only fail. Throws what the call itself would.
   */
  check?: ((args: Record<string, unknown>, ctx: CheckContext) => void | Promise<void>) | undefined;
  /**
   * The folders outside the agent's own this call would read (tools/folders.ts outsideFolders): the owner is asked to
   * let it, and the call then runs with them lent (`thread.lent`) instead of being refused.
   */
  outside?: ((args: Record<string, unknown>, ctx: CheckContext) => string[] | Promise<string[]>) | undefined;
  /** What the call would change in a file, shown to the owner when they are asked to confirm it. */
  preview?: ((args: Record<string, unknown>, ctx: CheckContext) => Promise<FileChange | undefined>) | undefined;
  /** What the owner reads about the call when asked to confirm it, in place of arguments that say nothing (an id). */
  explain?: ((args: Record<string, unknown>) => string | undefined) | undefined;
  /** The card's question, for a tool that says it better than its name and the reason it asks. */
  question?: ((args: Record<string, unknown>, agent: string) => string) | undefined;
  /** What the call deletes when it does (a forced `rm`), resolved where it runs, for the owner's card (D-266). */
  deletes?: ((args: Record<string, unknown>, ctx: CheckContext) => Deletion | undefined) | undefined;
  /**
   * The call changes what the owner set up (their contacts, channels, agents, settings): it runs only on the owner's
   * own word in this chat, never another agent's (DECISIONS.md#d-140); the mode, or `keepsCard`, says if it asks.
   */
  ownerSetting?: ((args: Record<string, unknown>) => boolean) | undefined;
  /**
   * Total and the agent's own rule `auto` do not skip this call's card (DECISIONS.md#d-143): `card`, nothing does, not
   * even a grant; `grant`, only the owner's grant for it does.
   */
  keepsCard?:
    | ((args: Record<string, unknown>, agent: AgentRecord, ctx?: CheckContext) => KeepsCard | undefined)
    | undefined;
  /** What this call does only because the owner asked: their words are read for it first (engine/owner-meant.ts). */
  asksFor?: ((args: Record<string, unknown>, ctx: CheckContext) => AskedFor | undefined) | undefined;
  /**
   * How long the turn waits for the owner's yes before it goes on without it, the card staying open: a contact is not
   * left in silence meanwhile. The turn's own wait when unset.
   */
  waitMs?: number | undefined;
  /** Checks the model's arguments; a failure goes back to the model as the tool's result. */
  parse(raw: Record<string, unknown>): { ok: true; args: Record<string, unknown> } | { ok: false; error: string };
  /** Short human title for the tool card ("Opened github.com"). Gets the raw arguments. */
  title(args: Record<string, unknown>): string;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<string>;
};

type Args = z.ZodObject;

/** One definition per tool: the zod schema is the spec the model sees and the check its arguments go through. */
export function defineTool<S extends Args>(def: {
  name: string;
  description: string;
  args: S;
  effect: Effect;
  appOnly?: true;
  approvalForCall?: (
    args: z.output<S>,
    ctx: Pick<ToolContext, "agent" | "thread" | "run" | "call">,
  ) => Promise<ApprovalTarget>;
  confirm?: Confirm | ((args: z.output<S>, ctx?: CheckContext) => Confirm);
  untrustedWhy?: UntrustedWhy;
  onThisComputer?: (args: z.output<S>, ctx: Pick<ToolContext, "agent" | "call">) => Promise<boolean>;
  deadlineMs: number;
  cut?: string;
  local?: (args: z.output<S>) => boolean;
  reads?: (args: z.output<S>) => boolean;
  scratch?: (args: z.output<S>) => boolean;
  workspace?: true;
  needsCap?: string;
  when?: (thread: Thread) => boolean;
  check?: (args: z.output<S>, ctx: CheckContext) => void | Promise<void>;
  outside?: (args: z.output<S>, ctx: CheckContext) => string[] | Promise<string[]>;
  preview?: (args: z.output<S>, ctx: CheckContext) => Promise<FileChange | undefined>;
  explain?: (args: z.output<S>) => string | undefined;
  deletes?: (args: z.output<S>, ctx: CheckContext) => Deletion | undefined;
  ownerSetting?: (args: z.output<S>) => boolean;
  keepsCard?: (args: z.output<S>, agent: AgentRecord, ctx?: CheckContext) => KeepsCard | undefined;
  asksFor?: (args: z.output<S>, ctx: CheckContext) => AskedFor | undefined;
  title(args: Partial<z.input<S>>): string;
  run(args: z.output<S>, ctx: ToolContext): Promise<string>;
}): Tool {
  let parameters: Record<string, unknown> | undefined;
  const approvalForCall = def.approvalForCall;
  return {
    name: def.name,
    description: def.description,
    get parameters() {
      if (!parameters) {
        const { $schema: _, ...schema } = z.toJSONSchema(def.args, { io: "input" }) as Record<string, unknown>;
        parameters = schema;
      }
      return parameters;
    },
    effect: def.effect,
    ...(def.appOnly ? { appOnly: true as const } : {}),
    ...(approvalForCall
      ? {
          approvalForCall: (a: Record<string, unknown>, ctx: Pick<ToolContext, "agent" | "thread" | "run" | "call">) =>
            approvalForCall(a as z.output<S>, ctx),
        }
      : {}),
    confirm: (a, ctx) =>
      typeof def.confirm === "function" ? def.confirm(a as z.output<S>, ctx) : (def.confirm ?? "never"),
    deadlineMs: def.deadlineMs,
    ...(def.cut ? { cut: def.cut } : {}),
    ...(def.untrustedWhy ? { untrustedWhy: def.untrustedWhy } : {}),
    ...(def.onThisComputer
      ? {
          onThisComputer: (a: Record<string, unknown>, ctx: Pick<ToolContext, "agent" | "call">) =>
            def.onThisComputer?.(a as z.output<S>, ctx) ?? Promise.resolve(false),
        }
      : {}),
    ...(def.workspace ? { workspace: true as const } : {}),
    ...(def.needsCap ? { needsCap: def.needsCap } : {}),
    ...(def.when ? { when: def.when } : {}),
    ...(def.check
      ? { check: (a: Record<string, unknown>, ctx: CheckContext) => def.check?.(a as z.output<S>, ctx) }
      : {}),
    ...(def.outside
      ? { outside: (a: Record<string, unknown>, ctx: CheckContext) => def.outside?.(a as z.output<S>, ctx) ?? [] }
      : {}),
    ...(def.preview
      ? { preview: async (a: Record<string, unknown>, ctx: CheckContext) => def.preview?.(a as z.output<S>, ctx) }
      : {}),
    ...(def.explain ? { explain: (a: Record<string, unknown>) => def.explain?.(a as z.output<S>) } : {}),
    ...(def.deletes
      ? { deletes: (a: Record<string, unknown>, ctx: CheckContext) => def.deletes?.(a as z.output<S>, ctx) }
      : {}),
    ...(def.ownerSetting
      ? { ownerSetting: (a: Record<string, unknown>) => def.ownerSetting?.(a as z.output<S>) === true }
      : {}),
    ...(def.keepsCard
      ? {
          keepsCard: (a: Record<string, unknown>, agent: AgentRecord, ctx?: CheckContext) =>
            def.keepsCard?.(a as z.output<S>, agent, ctx),
        }
      : {}),
    ...(def.asksFor
      ? { asksFor: (a: Record<string, unknown>, ctx: CheckContext) => def.asksFor?.(a as z.output<S>, ctx) }
      : {}),
    ...(def.local ? { local: (a: Record<string, unknown>) => def.local?.(a as z.output<S>) === true } : {}),
    ...(def.reads ? { reads: (a: Record<string, unknown>) => def.reads?.(a as z.output<S>) === true } : {}),
    ...(def.scratch ? { scratch: (a: Record<string, unknown>) => def.scratch?.(a as z.output<S>) === true } : {}),
    parse(raw) {
      const r = def.args.safeParse(raw);
      if (r.success) return { ok: true, args: r.data as Record<string, unknown> };
      return { ok: false, error: invalidArguments(def.name, r.error) };
    },
    title: (a) => def.title(a as Partial<z.input<S>>),
    run: (a, ctx) => def.run(a as z.output<S>, ctx),
  };
}

/** What the model reads back when its arguments do not fit the tool's schema. */
export function invalidArguments(tool: string, error: z.ZodError): string {
  return `invalid arguments for ${tool}: ${error.issues.map((i) => `${i.path.join(".") || "(args)"}: ${i.message}`).join("; ")}`;
}

/** Length and count bounds the arguments are still checked against here (zod): sent, they only cost prompt. */
const SIZE_KEYS = new Set(["minLength", "maxLength", "minItems", "maxItems"]);

/** The JSON schema the model reads, without the size bounds every call would carry for nothing (rules/PROMPT_SIZE.md). */
function withoutSizes(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutSizes);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).flatMap(([k, v]) =>
      // Inside `properties` the keys are argument names, never bounds: an argument may be called "maxLength".
      SIZE_KEYS.has(k) && typeof v === "number" ? [] : [[k, withoutSizes(v)]],
    ),
  );
}

export const toSpec = (t: Tool): ToolSpec => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: t.parameters },
});

const slim = new WeakMap<object, ToolSpec>();

/**
 * A tool as our own loop sends it to the model: its schema without size bounds, still checked here. Claude Code and
 * Codex keep the full schema, through APX's MCP server.
 */
export function modelSpec(spec: ToolSpec): ToolSpec {
  let out = slim.get(spec.function.parameters);
  if (!out || out.function.name !== spec.function.name || out.function.description !== spec.function.description) {
    out = { ...spec, function: { ...spec.function, parameters: withoutSizes(spec.function.parameters) as object } };
    slim.set(spec.function.parameters, out);
  }
  return out;
}
