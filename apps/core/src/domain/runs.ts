// Runs (one agent turn each) and their tool steps. A run row is written, with its input, before anything runs:
// the runs table is also the durable queue a restart picks up from.
import type { HarnessId, Run, RunEndReason, RunState, RunTrigger } from "@apx/protocol";
import { sql as raw, type Selectable } from "kysely";
import type { Bus } from "../bus.ts";
import type { RunsTable } from "../db/schema.ts";
import { failureOf, INTERRUPTED } from "./run-failure.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";
import type { ThreadContext } from "./threads.ts";

/** Who a run's input comes from. Stamped by the core, never parsed from text. */
export type FlowRoutineEvent = { flow: string; id: string; data: unknown };

export type Origin =
  | {
      kind: "user";
      message_id?: string;
      task_assignment?: { task: string; id: string } | null;
      /** Written in APX's panel in Chrome: the turn browses in the owner's Chrome (DECISIONS.md#d-198). */
      via?: "chrome";
      /** The task the message is about: the turn reads how it stands (DECISIONS.md#d-326). */
      about_task?: string;
    }
  | {
      kind: "agent";
      id: string;
      name: string;
      thread_id: string;
      run_id: string;
      task_assignment?: { task: string; id: string };
      /** The task (its id) this turn works on as its owner: it goes on until the task is delivered, no one-off report. */
      on_task?: string;
      /** The brief that opens a session of the owner's: their chat from now on, not a request to report on. */
      owner_session?: true;
      session_followup?: true;
      session_reply_requested?: true;
      session_reply?: true;
      /** That brief was written in a turn that read outside content: it reaches the session as untrusted. */
      outside?: true;
    }
  | { kind: "surface"; id: string; title: string }
  | { kind: "continuation"; id: string }
  /** A message on a channel (Telegram…): from the owner, or from a contact (then it is a third party's text). */
  | {
      kind: "channel";
      channel: string;
      conversation: string;
      person_id: string;
      name: string;
      role: "owner" | "contact";
      /** The original inbound platform event, not a reference in the message. */
      source_message?: string;
      /** The message it came in as; stamped for the owner's, which memory may quote. */
      message_id?: string;
    }
  /**
   * A contact wrote outside their channel's hours and the hours have begun: their kept messages are in the chat, and
   * this turn answers them (a third party's words, like a contact's channel message). See DECISIONS.md#d-136
   */
  | {
      kind: "hours_began";
      channel: string;
      conversation: string;
      person_id: string;
      name: string;
      /** When the first of them came. */
      since: string;
    }
  /** New mail the owner's Gmail check found worth a look (engine/mail-check.ts): the mail is a third party's text. */
  | { kind: "mail"; count: number; source?: "email" }
  /** A routine the owner scheduled: its prompt is the owner's own words. */
  | { kind: "routine"; id: string; name: string; event?: FlowRoutineEvent }
  /** The owner answered something the agent asked, after the turn that asked had ended. */
  | { kind: "input_answer"; input_id: string }
  /** A background command the agent started has ended. */
  | { kind: "job"; job_id: string; command: string; state: RunState; exit_code: number | null }
  /** A command the agent suggested, which the owner ran in a terminal, has ended. */
  | { kind: "terminal"; terminal_id: string; command: string; exit_code: number | null }
  /** The owner connected what an agent offered on a card in this chat, or saved its hat (engine/connect-wake.ts). */
  | { kind: "connected"; what: "integration" | "channel" | "hat"; id: string; label: string; message_id: string }
  /** The owner let agents go on after a pause: with a fresh budget, or with no limit this round (DECISIONS.md#d-081). */
  | { kind: "go_on"; mode: "reset" | "release" }
  /** The agent's task turn ended with the task still in progress: APX starts its next part (engine/task-continue.ts). */
  | {
      kind: "task_continue";
      task_id: string;
      title: string;
      part: number;
      of?: number;
      from_run?: string;
      /** The stage this turn opens a chat for (engine/task-next-stage.ts). */
      stage?: string;
      /** An active task's turn to look again, or its last one (engine/task-active.ts). */
      look?: "again" | "last";
    }
  /**
   * A chat's own plan going on after a result turn that only reported, or after the owner's turn that stopped with
   * steps left (`after: "owner"`), see engine/plan-continue.ts.
   */
  | { kind: "plan_continue"; from_run: string; after?: "owner" }
  /** APX found the agent's task open with nothing running on it, and asks it once to go on (engine/task-stall.ts). */
  | { kind: "stalled_task"; task_id: string; title: string }
  /** A reviewer returned a task that a project's coordinator started: the coordinator hears it (engine/task-work.ts). */
  | { kind: "task_feedback"; task_id: string; title: string; agent_id: string; name: string; run_id: string }
  /** The owner added a project or an agent: the super-agent offers to adapt it (engine/added.ts). */
  | { kind: "added"; what: "project" | "agent"; id: string; name: string }
  /** The computer the agent started in this chat is up, or did not start (environments/ready.ts). */
  | { kind: "computer_ready"; ready: boolean; error?: string }
  /**
   * A task an agent created and gave to another one was closed by that one (DECISIONS.md#d-076). `by`: the super-agent
   * hears of a task someone else created (its creator's name), to tell the owner (DECISIONS.md#d-161).
   */
  | {
      kind: "task_result";
      task_id: string;
      title: string;
      state: "done" | "dropped";
      agent_id: string;
      name: string;
    }
  | ({ kind: "delegation_result" } & DelegationResult)
  /** Answers of teammates asked in one turn, delivered together once all are in or the hold ran out (DECISIONS.md#d-194). */
  | { kind: "delegation_results"; results: Array<DelegationResult & { answer: string }> }
  /** A workflow the agent started ended: its result, the team's words (DECISIONS.md#d-273). */
  | { kind: "workflow_result"; workflow_id: string; name: string; state: "done" | "failed" | "stopped" | "running" };

/** A delegated run that ended, as its caller hears of it. */
export type DelegationResult = {
  agent_id: string;
  name: string;
  thread_id: string;
  run_id: string;
  state: RunState;
  /** Why it ended (`step_limit`: it reported progress, not a result); absent on runs older than the field. */
  end_reason?: RunEndReason;
  /** Its calls with an effect as APX recorded them (`actionsOf`), absent on runs older than the field. */
  actions?: string[];
  /** The session's name, to continue it with its context. */
  session?: string;
  /** Why APX stopped going on with it after a limit cut it short (DECISIONS.md#d-116): the owner decides. */
  stopped?: string;
  /** How it went when not well (`outcomeOf`): no answer, failed actions, an error. */
  outcome?: { level: "warn" | "error"; why: string };
};

/**
 * What speaks for the owner in a chat on the computer, and so may run there: their words (from the app or as the owner
 * on a channel), their answers, what they set running, and their own agents' results. A contact, a widget or an
 * outside app's agent never runs on it (DECISIONS.md#d-151).
 */
export const runsOnComputer = (o: Origin): boolean => {
  switch (o.kind) {
    case "user":
    case "input_answer":
    case "computer_ready":
    case "go_on":
    case "job":
    case "terminal":
    case "connected":
    case "routine":
    case "stalled_task":
    case "task_continue":
    case "plan_continue":
    case "task_result":
    case "task_feedback":
    case "delegation_result":
    case "delegation_results":
    case "workflow_result":
      return true;
    case "channel":
      return o.role === "owner";
    case "agent":
      if (o.session_followup || o.session_reply) return false;
      return o.id !== "external" && !o.id.startsWith("client:");
    default:
      return false;
  }
};

/**
 * The turn browses in the owner's Chrome: they wrote from APX's panel there, or answered something such a turn asked.
 * Every other turn uses APX's own browser (DECISIONS.md#d-198).
 */
export function inChrome(o: Origin | undefined, askedIn: (inputId: string) => Origin | undefined, depth = 0): boolean {
  if (o?.kind === "user") return o.via === "chrome";
  if (o?.kind !== "input_answer" || depth >= 10) return false;
  return inChrome(askedIn(o.input_id), askedIn, depth + 1);
}

/** The owner speaking: from the app, or on a channel as the owner (never a contact). */
export const ownerOrigin = (o: Origin | undefined): o is Extract<Origin, { kind: "user" | "channel" }> =>
  o?.kind === "user" || (o?.kind === "channel" && o.role === "owner");

/**
 * The owner asked for this run: their own message, or their answer to something asked in a run they had asked for.
 * An answer to a question another agent's, a contact's or a job's run raised is not their word on that run's request.
 * `askedIn` gives the origin of the run that raised an input.
 */
export function ownerAsked(
  o: Origin | undefined,
  askedIn: (inputId: string) => Origin | undefined,
  depth = 0,
): boolean {
  if (ownerOrigin(o)) return true;
  if (o?.kind !== "input_answer" || depth >= 10) return false;
  return ownerAsked(askedIn(o.input_id), askedIn, depth + 1);
}

/**
 * Who a task chat's task came from: the owner, or the run of the agent that created it (that run decides whether the
 * task is the owner's work, DECISIONS.md#d-265); undefined outside a task chat.
 */
export type TaskOrigin = "owner" | { run: string } | undefined;

export function taskOrigin(
  tasks: {
    get(id: string): { created_by: string } | undefined;
    events(id: string): Array<{ op: string; data: Record<string, unknown> }>;
  },
  taskId?: string,
): TaskOrigin {
  const task = taskId ? tasks.get(taskId) : undefined;
  if (!task || !taskId) return undefined;
  if (task.created_by === "owner") return "owner";
  const run = tasks.events(taskId).find((e) => e.op === "create")?.data.from_run;
  return typeof run === "string" ? { run } : undefined;
}

/** An outside app's agent (a model-driven client), never one of the owner's own agents. */
export const outsideAgent = (id: string): boolean => id === "external" || id.startsWith("client:");

/**
 * What a turn may do in the owner's Chrome: browse only there (`all`: written in APX's panel in Chrome), open or use a
 * tab there when it asks (`asked`), or nothing.
 */
export type ChromeReach = "all" | "asked" | undefined;

/** A run as `chromeReach` follows it up to whoever asked for it. */
export type ReachRun = { origin?: Origin; parent_run_id?: string; task: TaskOrigin };

/** The run that raised an input, and a run by id; `task`: where its chat's task came from. */
export type ReachLookup = { inputRun(inputId: string): string | undefined; run(runId: string): ReachRun | undefined };

/**
 * The owner's own work reaches their Chrome: their words, their answers, a routine they scheduled (it runs their
 * words), a task they created (DECISIONS.md#d-223), and what their own agents do for one of those: a helper it delegated
 * to and the turn that hears its result (DECISIONS.md#d-226), and a task it created or assigned there
 * (DECISIONS.md#d-265). A contact, an outside app's agent and work an agent started on its own reach nothing.
 */
export function chromeReach(o: Origin | undefined, task: TaskOrigin, at: ReachLookup, depth = 0): ChromeReach {
  if (o?.kind === "user" && o.via === "chrome") return "all";
  if (ownerOrigin(o) || o?.kind === "routine" || task === "owner") return "asked";
  if (depth >= 10) return undefined;
  const up = (runId: string | undefined): ChromeReach => {
    const run = runId ? at.run(runId) : undefined;
    return run && chromeReach(run.origin, run.task, at, depth + 1);
  };
  /** A task outlives the turn that made it: it reaches the owner's Chrome when asked, never only there. */
  const asTask = (reach: ChromeReach): ChromeReach => reach && "asked";
  const viaOrigin = (): ChromeReach => {
    switch (o?.kind) {
      case "input_answer":
        return up(at.inputRun(o.input_id));
      case "agent":
        if (outsideAgent(o.id) || o.session_followup || o.session_reply) return undefined;
        return o.task_assignment ? asTask(up(o.run_id)) : up(o.run_id);
      case "delegation_result":
        return up(at.run(o.run_id)?.parent_run_id);
      case "delegation_results":
        return up(at.run(o.results[0]?.run_id ?? "")?.parent_run_id);
      default:
        return undefined;
    }
  };
  return viaOrigin() ?? (typeof task === "object" ? asTask(up(task.run)) : undefined);
}

/** `chromeReach`'s lookups over the store. */
export const reachIn = (store: {
  inputs: { get(id: string): { run_id: string } | undefined };
  runs: { get(id: string): RunRecord | undefined };
  threads: { get(id: string): { task_id?: string | null } | undefined };
  tasks: Parameters<typeof taskOrigin>[0];
}): ReachLookup => ({
  inputRun: (id) => store.inputs.get(id)?.run_id,
  run(id) {
    const run = store.runs.get(id);
    if (!run) return undefined;
    const task = store.threads.get(run.thread_id)?.task_id ?? undefined;
    return {
      ...(run.input?.origin ? { origin: run.input.origin } : {}),
      ...(run.parent_run_id ? { parent_run_id: run.parent_run_id } : {}),
      task: taskOrigin(store.tasks, task),
    };
  },
});

/** The session of the sub-thread where the super-agent checks words a channel could not vouch for (DECISIONS.md#d-144). */
export const OWNER_CHECK = "owner-check";

/** The session of the sub-thread where the super-agent answers what a contact's agent could not (DECISIONS.md#d-269). */
export const CONTACT_CONSULT = "contact-consult";

/** A turn on the super-agent's answer to such words: it goes on with that chat's conversation, on its channel. */
export const answersChecked = (o: Origin | undefined): boolean =>
  o?.kind === "delegation_result" && o.session === OWNER_CHECK;

/** A file or image the owner attached to the message that started the run. */
export type Attachment = { media_id: string; kind: "image" | "audio" | "file"; mime: string; name: string };
export type RunInput = {
  /** The requested one-shot reply has been settled. */
  session_replied?: true;
  origin: Origin;
  text: string;
  /** Delegation explicitly handles a different goal from task assignments in its caller's turn. */
  task_independent?: boolean;
  attachments?: Attachment[];
  /** The executing turn's project context, independent of later chat moves. */
  project_at_start?: { id: string; name: string };
  /** The turn's destination; null means the app. Kept across waits and restarts. */
  reply_to?: ThreadContext["reply_to"] | null;
  /** This run picks up the turn a restart of APX cut off (that run's id); such a run is never resumed again. */
  resume_of?: string;
  /** A delegated run APX started to go on with one a limit cut short (that run's id); never continued again. */
  continues?: string;
  /** A result turn that gave no answer, tried once more (that run's id); never retried again. */
  retry_of?: string;
  /** The owner's messages this turn took while it worked (steered in), so it answers them too. */
  owner_messages?: string[];
  /** Home's turn the owner started with "Do it here" on a project's card: that project's notes and skills come in. */
  project_focus?: string;
  /** The owner's own words in a chat that may wear a hat: read for one they name as the turn starts. */
  names_hat?: true;
};
export type RunRecord = Run & { input?: RunInput; message_id?: string };

export const TERMINAL: ReadonlySet<RunState> = new Set(["completed", "failed", "canceled"]);

const toRun = (r: Selectable<RunsTable>): RunRecord => ({
  id: r.id,
  thread_id: r.thread_id,
  agent_id: r.agent_id,
  state: r.state as RunState,
  trigger: r.trigger as RunTrigger,
  ...opt("parent_run_id", r.parent_run_id),
  depth: Number(r.depth),
  ...opt("deadline_at", r.deadline_at),
  ...(r.harness ? { harness: r.harness as HarnessId } : {}),
  ...opt("model", r.model),
  ...opt("error", r.error),
  ...(r.end_reason ? { end_reason: r.end_reason as RunEndReason } : {}),
  ...opt("resets_at", r.resets_at),
  started_at: r.started_at,
  ...opt("ended_at", r.ended_at),
  ...(r.usage ? { usage: JSON.parse(r.usage) as NonNullable<Run["usage"]> } : {}),
  tool_calls: Number(r.tool_calls),
  ...opt("activity", r.activity),
  ...(r.input ? { input: JSON.parse(r.input) as RunInput } : {}),
  ...opt("message_id", r.message_id),
});

/** The shape clients get: input and bookkeeping stay in the core; a failure goes with its kind, for the app to word. */
export const publicRun = ({ input: _i, message_id: _m, ...r }: RunRecord): Run => {
  const failure = r.state === "failed" ? failureOf(r.error, r.end_reason) : undefined;
  return failure ? { ...r, failure } : r;
};

export type StepState = "running" | "ok" | "error" | "unknown" | "skipped";
export type Step = {
  call_id: string;
  tool: string;
  args: Record<string, unknown>;
  effect: string;
  state: StepState;
  result: string | undefined;
};

/** A tool call found by search, with the run that made it. */
export type StepHit = {
  run_id: string;
  thread_id: string;
  agent_id: string;
  tool: string;
  args: string;
  state: StepState;
  result: string | undefined;
  started_at: string;
};

/** How many of the newest indexed tool calls one search checks: a common word must not read the whole history. */
const SEARCH_CANDIDATES = 200;

const LIVE = ["queued", "submitted", "working", "input-required"] as const;
/** What holds one of a thread's delegation slots: waiting for the owner does not (DECISIONS.md#d-096). */
const AT_WORK = ["submitted", "working"] as const;

/**
 * Fresh tokens a run spent: its input less what the provider read from its cache, plus its output. Every model call
 * of a turn sends the whole conversation again, mostly cached, so counting that would charge it once per call. A run
 * without usage counts as zero.
 */
const runTokens = raw<number>`max(coalesce(json_extract(usage, '$.input'), 0) - coalesce(json_extract(usage, '$.cached'), 0), 0) + coalesce(json_extract(usage, '$.output'), 0)`;

export function runsRepo({ one, all, run }: Sql, bus: Bus) {
  const emit = (r: RunRecord) => bus.emit({ type: "run.updated", run: publicRun(r) });
  const repo = {
    /** What the turn's model is thinking now, shown live and never stored; "" when it stopped. */
    thinking(r: Pick<RunRecord, "id" | "thread_id">, text: string): void {
      bus.emit({ type: "run.thinking", run_id: r.id, thread_id: r.thread_id, text });
    },
    get(id: string): RunRecord | undefined {
      const r = one(qb.selectFrom("runs").selectAll().where("id", "=", id));
      return r ? toRun(r) : undefined;
    },
    pendingSessionReplies(): RunRecord[] {
      return all(
        qb
          .selectFrom("runs")
          .selectAll()
          .where("trigger", "=", "a2a")
          .where("state", "in", ["completed", "failed"])
          .where(raw<boolean>`json_extract(input, '$.origin.session_reply_requested') = 1`)
          .where(raw<boolean>`json_extract(input, '$.session_replied') is null`)
          .where(raw<boolean>`(error is null or error != ${INTERRUPTED.error})`),
      ).map(toRun);
    },
    markSessionReplied(id: string): void {
      run(
        qb
          .updateTable("runs")
          .set({ input: raw<string>`json_set(input, '$.session_replied', json('true'))` })
          .where("id", "=", id),
      );
    },
    list(threadId: string, limit = 20): RunRecord[] {
      return all(
        qb.selectFrom("runs").selectAll().where("thread_id", "=", threadId).orderBy("created_at", "desc").limit(limit),
      ).map(toRun);
    },
    /** Latest inserted run in a chat: rowid distinguishes starts that share a timestamp. */
    latestId(threadId: string): string | undefined {
      return one(
        qb
          .selectFrom("runs")
          .select("id")
          .where("thread_id", "=", threadId)
          .orderBy(raw<number>`rowid`, "desc")
          .limit(1),
      )?.id;
    },
    /** Memory jobs can run long after their turn; select before the anchor, not from the newest chat page. */
    memoryWindow(anchor: RunRecord): RunRecord[] {
      return all(
        qb
          .selectFrom("runs")
          .selectAll()
          .where("thread_id", "=", anchor.thread_id)
          .where("agent_id", "=", anchor.agent_id)
          .where("state", "=", "completed")
          .where("started_at", "<=", anchor.started_at)
          .where(raw<boolean>`rowid <= (SELECT rowid FROM runs WHERE id = ${anchor.id})`)
          .where(raw<boolean>`(json_extract(input, '$.origin.kind') = 'user' OR
          (json_extract(input, '$.origin.kind') = 'channel' AND json_extract(input, '$.origin.role') = 'owner'))`)
          .orderBy("started_at", "desc")
          .orderBy("created_at", "desc")
          .orderBy(raw`rowid`, "desc")
          .limit(3),
      ).map(toRun);
    },
    /** An agent's runs, newest first; `before` pages back by creation time. */
    /** The top-level chats an agent ran in, by its latest turn there, newest first. */
    chatsOf(agentId: string, limit: number): Array<{ id: string; title: string; kind: string; at: string }> {
      return all(
        qb
          .selectFrom("runs")
          .innerJoin("threads", "threads.id", "runs.thread_id")
          .select((eb) => [
            "threads.id",
            eb.fn.coalesce("threads.custom_title", "threads.title").as("title"),
            "threads.kind",
            eb.fn.max("runs.created_at").as("at"),
          ])
          .where("runs.agent_id", "=", agentId)
          .where("threads.parent_id", "is", null)
          .where("threads.archived", "=", 0)
          .groupBy("threads.id")
          .orderBy("at", "desc")
          .limit(limit),
      ) as Array<{ id: string; title: string; kind: string; at: string }>;
    },
    byAgent(agentId: string, limit: number, before?: string): RunRecord[] {
      return all(
        qb
          .selectFrom("runs")
          .selectAll()
          .where("agent_id", "=", agentId)
          .$if(before !== undefined, (q) => q.where("created_at", "<", before as string))
          .orderBy("created_at", "desc")
          .limit(limit),
      ).map(toRun);
    },
    create(r: {
      thread_id: string;
      agent_id: string;
      trigger: RunTrigger;
      input: RunInput;
      parent_run_id?: string | undefined;
      depth?: number;
      deadline_at: string;
      /** `queued`: a delegation that waits for a slot; the engine never picks it up until it is released. */
      state?: "submitted" | "queued";
    }): RunRecord {
      const id = newId("run");
      const ts = now();
      const input: RunInput = { ...r.input, project_at_start: undefined };
      const last = one(qb.selectFrom("runs").select((eb) => eb.fn.max("queue_order").as("n")));
      run(
        qb.insertInto("runs").values({
          id,
          queue_order: Number(last?.n ?? 0) + 1,
          thread_id: r.thread_id,
          agent_id: r.agent_id,
          state: r.state ?? "submitted",
          trigger: r.trigger,
          input: JSON.stringify(input),
          parent_run_id: r.parent_run_id ?? null,
          depth: r.depth ?? 0,
          deadline_at: r.deadline_at,
          started_at: ts,
          created_at: ts,
        }),
      );
      const created = repo.get(id) as RunRecord;
      emit(created);
      return created;
    },
    /** Called with the same project selection as the executing turn, before its first await. */
    captureProject(id: string, projectId: string | undefined): void {
      const cur = repo.get(id);
      if (!cur?.input) return;
      const project = projectId
        ? one(qb.selectFrom("projects").select(["id", "name"]).where("id", "=", projectId))
        : undefined;
      const input: RunInput = {
        ...cur.input,
        project_at_start: project ? { id: project.id, name: project.name } : undefined,
      };
      run(
        qb
          .updateTable("runs")
          .set({ input: JSON.stringify(input) })
          .where("id", "=", id),
      );
    },
    /** Oldest admitted run of the thread that has not started. */
    nextQueued(threadId: string): RunRecord | undefined {
      const r = one(
        qb
          .selectFrom("runs")
          .selectAll()
          .where("thread_id", "=", threadId)
          .where("state", "=", "submitted")
          .orderBy("queue_order")
          .limit(1),
      );
      return r ? toRun(r) : undefined;
    },
    /** The turn took this message of the owner's while it worked: their words reached it (DECISIONS.md#d-322). */
    tookOwnerMessage(id: string, messageId: string): void {
      const cur = repo.get(id);
      if (!cur?.input || cur.input.owner_messages?.includes(messageId)) return;
      const input: RunInput = { ...cur.input, owner_messages: [...(cur.input.owner_messages ?? []), messageId] };
      run(
        qb
          .updateTable("runs")
          .set({ input: JSON.stringify(input) })
          .where("id", "=", id),
      );
    },
    /** The text an owner's turn that has not started will read (they edited their waiting message). */
    setText(id: string, text: string): RunRecord | undefined {
      const cur = repo.get(id);
      if (!cur?.input) return cur;
      run(
        qb
          .updateTable("runs")
          .set({ input: JSON.stringify({ ...cur.input, text }) })
          .where("id", "=", id),
      );
      return repo.get(id);
    },
    /** Gives these runs the places in line they hold between them, in this order. */
    reorder(ids: readonly string[]): void {
      const places = all(
        qb
          .selectFrom("runs")
          .select("queue_order")
          .where("id", "in", [...ids]),
      )
        .map((r) => Number(r.queue_order))
        .sort((a, b) => a - b);
      ids.forEach((id, i) => {
        run(
          qb
            .updateTable("runs")
            .set({ queue_order: places[i] ?? null })
            .where("id", "=", id),
        );
      });
    },
    /** Puts a turn that has not started first in its thread's line. */
    toFront(id: string): void {
      const cur = repo.get(id);
      if (!cur) return;
      const first = one(
        qb
          .selectFrom("runs")
          .select((eb) => eb.fn.min("queue_order").as("n"))
          .where("thread_id", "=", cur.thread_id)
          .where("state", "=", "submitted"),
      );
      run(
        qb
          .updateTable("runs")
          .set({ queue_order: Number(first?.n ?? 1) - 1 })
          .where("id", "=", id),
      );
    },
    queuedThreads(): string[] {
      return all(qb.selectFrom("runs").select("thread_id").distinct().where("state", "=", "submitted")).map(
        (r) => r.thread_id,
      );
    },
    /** The thread's runs that have not started, delegations waiting for a slot included. */
    queuedIds(threadId: string): string[] {
      return all(
        qb
          .selectFrom("runs")
          .select("id")
          .where("thread_id", "=", threadId)
          .where("state", "in", ["submitted", "queued"]),
      ).map((r) => r.id);
    },
    /** The delegations from this thread waiting for a slot, oldest first. */
    held(parentThreadId: string): RunRecord[] {
      return all(
        qb
          .selectFrom("runs as r")
          .innerJoin("threads as t", "t.id", "r.thread_id")
          .selectAll("r")
          .where("t.parent_id", "=", parentThreadId)
          .where("r.state", "=", "queued")
          .orderBy("r.created_at")
          .orderBy(raw`r.rowid`),
      ).map(toRun);
    },
    /** Threads with delegations waiting for a slot. */
    heldParents(): string[] {
      return all(
        qb
          .selectFrom("runs as r")
          .innerJoin("threads as t", "t.id", "r.thread_id")
          .select("t.parent_id")
          .distinct()
          .where("r.state", "=", "queued"),
      ).flatMap((r) => (r.parent_id ? [r.parent_id] : []));
    },
    /** Runs a crash or restart left mid-turn. */
    interrupted(): RunRecord[] {
      return all(qb.selectFrom("runs").selectAll().where("state", "in", ["working", "input-required"])).map(toRun);
    },
    /** Runs a provider's usage limit stopped that ended since `since`, oldest first. */
    limitStopped(since: string): RunRecord[] {
      return all(
        qb
          .selectFrom("runs")
          .selectAll()
          .where("state", "=", "failed")
          .where("end_reason", "=", "provider_limit")
          .where("ended_at", ">=", since)
          .orderBy("ended_at"),
      ).map(toRun);
    },
    children(runId: string): RunRecord[] {
      return all(qb.selectFrom("runs").selectAll().where("parent_run_id", "=", runId)).map(toRun);
    },
    /**
     * Turns agents started on their own (delegations, results waking callers) in these threads since the owner last
     * wrote (`since`: in the app, or on a channel as the owner, never as a contact), or since `after` when later;
     * only `agentId`'s turns when given. The stall guard counts work, not admitted attempts.
     */
    unattended(
      threadIds: string[],
      after?: string,
      options: { agentId?: string; startedOnly?: boolean } = {},
    ): { runs: number; tokens: number; since: string } {
      if (!threadIds.length) return { runs: 0, tokens: 0, since: "" };
      const last = one(
        qb
          .selectFrom("runs")
          .select((eb) => eb.fn.max("created_at").as("at"))
          .where("thread_id", "in", threadIds)
          .where((eb) =>
            eb.or([
              eb("trigger", "=", "user"),
              eb.and([eb("trigger", "=", "channel"), eb(raw`json_extract(input, '$.origin.role')`, "=", "owner")]),
            ]),
          ),
      );
      const r = one(
        qb
          .selectFrom("runs")
          .select((eb) => [eb.fn.countAll<number>().as("n"), raw<number>`coalesce(sum(${runTokens}), 0)`.as("t")])
          .where("thread_id", "in", threadIds)
          .where("trigger", "in", ["a2a", "a2a_result", "system"])
          // Turn start records its display id in the same transaction (D-251), even before any model or tool call.
          .$if(options.startedOnly === true, (q) => q.where("message_id", "is not", null))
          .where("state", "!=", "queued")
          .$if(options.agentId !== undefined, (q) => q.where("agent_id", "=", options.agentId ?? ""))
          .where("created_at", ">", [String(last?.at ?? ""), after ?? ""].sort().at(-1) ?? ""),
      );
      return { runs: Number(r?.n ?? 0), tokens: Number(r?.t ?? 0), since: String(last?.at ?? "") };
    },
    /** Turns and tokens by model since `since` (optionally in one project's threads). */
    /** Tokens and turns by model since `since`: of a project, of one chat, or of several chats (a task's). */
    usage(
      since: string,
      projectId?: string,
      threadId?: string | string[],
    ): Array<{ model: string; harness: string; runs: number; input: number; output: number }> {
      const threads = threadId === undefined ? undefined : [threadId].flat();
      if (threads && !threads.length) return [];
      const rows = all(
        qb
          .selectFrom("runs as r")
          .innerJoin("threads as t", "t.id", "r.thread_id")
          .select((eb) => [
            "r.model as model",
            "r.harness as harness",
            eb.fn.countAll<number>().as("n"),
            raw<number>`coalesce(sum(json_extract(r.usage, '$.input')), 0)`.as("i"),
            raw<number>`coalesce(sum(json_extract(r.usage, '$.output')), 0)`.as("o"),
          ])
          .where("r.model", "is not", null)
          .where("r.started_at", ">=", since)
          .$if(!!projectId, (q) => q.where("t.project_id", "=", projectId as string))
          .$if(!!threads, (q) => q.where("r.thread_id", "in", threads as string[]))
          .groupBy(["r.model", "r.harness"])
          .orderBy("n", "desc"),
      );
      return rows.map((r) => ({
        model: String(r.model),
        harness: String(r.harness ?? "native"),
        runs: Number(r.n),
        input: Number(r.i),
        output: Number(r.o),
      }));
    },
    /** Every run of one chat, however many the apps loaded: count, failures, seconds at work and tokens. */
    threadTotals(threadId: string): {
      runs: number;
      failed: number;
      seconds: number;
      input: number;
      output: number;
      cached: number;
    } {
      const r = one(
        qb
          .selectFrom("runs")
          .select((eb) => [
            eb.fn.countAll<number>().as("n"),
            raw<number>`coalesce(sum(state = 'failed'), 0)`.as("f"),
            raw<number>`coalesce(sum((julianday(ended_at) - julianday(started_at)) * 86400), 0)`.as("s"),
            raw<number>`coalesce(sum(json_extract(usage, '$.input')), 0)`.as("i"),
            raw<number>`coalesce(sum(json_extract(usage, '$.output')), 0)`.as("o"),
            raw<number>`coalesce(sum(json_extract(usage, '$.cached')), 0)`.as("c"),
          ])
          .where("thread_id", "=", threadId),
      );
      return {
        runs: Number(r?.n ?? 0),
        failed: Number(r?.f ?? 0),
        seconds: Math.round(Number(r?.s ?? 0) * 10) / 10,
        input: Number(r?.i ?? 0),
        output: Number(r?.o ?? 0),
        cached: Number(r?.c ?? 0),
      };
    },
    /** Runs in this thread's sub-threads admitted or at work (not those queued or waiting for the owner). */
    activeDelegations(parentThreadId: string): number {
      const r = one(
        qb
          .selectFrom("runs as r")
          .innerJoin("threads as t", "t.id", "r.thread_id")
          .select((eb) => eb.fn.countAll<number>().as("n"))
          .where("t.parent_id", "=", parentThreadId)
          .where("r.state", "in", AT_WORK),
      );
      return Number(r?.n ?? 0);
    },
    setReplyTo(id: string, replyTo: RunInput["reply_to"]): void {
      const input = repo.get(id)?.input;
      // A bounded follow-up keeps the destination approved at admission.
      if (input && input.origin.kind !== "continuation")
        run(
          qb
            .updateTable("runs")
            .set({ input: JSON.stringify({ ...input, reply_to: replyTo ?? null }) })
            .where("id", "=", id),
        );
    },
    /** Moves a working run's deadline (an engine session's, while it keeps working). */
    setDeadline(id: string, at: string): void {
      run(qb.updateTable("runs").set({ deadline_at: at }).where("id", "=", id).where("ended_at", "is", null));
    },
    /** `end`: why it ended, when known (and when a provider limit lifts). */
    setState(
      cur: RunRecord,
      state: RunState,
      error?: string,
      end?: { reason: RunEndReason; resets_at?: string | undefined },
    ): RunRecord {
      const terminal = TERMINAL.has(state);
      const base = repo.get(cur.id) ?? cur;
      const next: RunRecord = {
        ...base,
        // Ended runs are doing nothing.
        ...(terminal ? { activity: undefined } : {}),
        state,
        ...(error ? { error } : {}),
        ...(end ? { end_reason: end.reason, ...(end.resets_at ? { resets_at: end.resets_at } : {}) } : {}),
        ...(state === "working" && base.state === "submitted" ? { started_at: now() } : {}),
        ...(terminal ? { ended_at: now() } : {}),
      };
      run(
        qb
          .updateTable("runs")
          .set({
            state,
            error: next.error ?? null,
            started_at: next.started_at,
            ended_at: next.ended_at ?? null,
            activity: next.activity ?? null,
            end_reason: next.end_reason ?? null,
            resets_at: next.resets_at ?? null,
          })
          .where("id", "=", cur.id),
      );
      emit(next);
      return next;
    },
    patch(
      cur: RunRecord,
      p: { harness?: HarnessId; model?: string; message_id?: string; usage?: NonNullable<Run["usage"]> },
    ): RunRecord {
      // From the stored row: activity counters change underneath the turn's own copy.
      const next: RunRecord = { ...(repo.get(cur.id) ?? cur), ...p };
      run(
        qb
          .updateTable("runs")
          .set({
            harness: next.harness ?? null,
            model: next.model ?? null,
            message_id: next.message_id ?? null,
            usage: next.usage ? JSON.stringify(next.usage) : null,
          })
          .where("id", "=", cur.id),
      );
      emit(next);
      return next;
    },

    /** What the run is doing now; `tool` counts one more tool call. Cleared when the run ends. */
    setActivity(runId: string, activity: string | undefined, tool = false): void {
      run(
        qb
          .updateTable("runs")
          .set((eb) => ({ activity: activity ?? null, tool_calls: eb("tool_calls", "+", tool ? 1 : 0) }))
          .where("id", "=", runId),
      );
      const cur = repo.get(runId);
      if (cur) emit(cur);
    },
    /** Running work and the latest finished background work (delegations, wakes, routines; not plain chat turns). */
    jobs(finished: number): { running: RunRecord[]; finished: RunRecord[] } {
      return {
        running: all(
          qb.selectFrom("runs as r").selectAll("r").where("r.state", "in", LIVE).orderBy("r.created_at", "desc"),
        ).map(toRun),
        // One walk of runs_memory_completed per state: `state IN (...)` with this order sorted every finished run.
        finished: [...TERMINAL]
          .flatMap((state) =>
            all(
              qb
                .selectFrom("runs as r")
                .innerJoin("threads as t", "t.id", "r.thread_id")
                .selectAll("r")
                .where("r.state", "=", state)
                .where((eb) => eb.or([eb("r.trigger", "!=", "user"), eb("t.parent_id", "is not", null)]))
                .orderBy("r.ended_at", "desc")
                .limit(finished),
            ),
          )
          .sort((a, b) => String(b.ended_at ?? "").localeCompare(String(a.ended_at ?? "")))
          .slice(0, finished)
          .map(toRun),
      };
    },
    /** Runs completed after `since`, newest first, optionally through an inclusive window end. */
    completedSince(since: string, until?: string): RunRecord[] {
      return all(
        qb
          .selectFrom("runs")
          .selectAll()
          .where("state", "=", "completed")
          .where("ended_at", ">", since)
          .$if(until !== undefined, (q) => q.where("ended_at", "<=", until as string))
          .orderBy("ended_at", "desc"),
      ).map(toRun);
    },

    // ── steps ──────────────────────────────────────────────────────────
    /** Written before the tool runs (recovery reads it). Returns the step id. */
    beginStep(
      runId: string,
      s: { call_id: string; tool: string; args: Record<string, unknown>; effect: string },
    ): string {
      const next = one(
        qb
          .selectFrom("steps")
          .select((eb) => eb(eb.fn.coalesce(eb.fn.max("seq"), eb.lit(0)), "+", 1).as("n"))
          .where("run_id", "=", runId),
      );
      const seq = Number(next?.n ?? 1);
      const id = newId("stp");
      run(
        qb.replaceInto("steps").values({
          id,
          run_id: runId,
          seq,
          call_id: s.call_id,
          tool: s.tool,
          args: JSON.stringify(s.args),
          effect: s.effect,
          state: "running",
          started_at: now(),
        }),
      );
      return id;
    },
    /** `result` is the short form shown in recovery notes; `output` the whole text, kept for read_output. */
    endStep(runId: string, callId: string, state: StepState, result: string, output?: string): void {
      run(
        qb
          .updateTable("steps")
          .set({ state, result, output: output ?? null, ended_at: now() })
          .where("run_id", "=", runId)
          .where("call_id", "=", callId),
      );
    },
    /** A step's full output, only from a run of the given thread (an agent reads its own thread's outputs). */
    output(stepId: string, threadId: string): string | undefined {
      const r = one(
        qb
          .selectFrom("steps as s")
          .innerJoin("runs as r", "r.id", "s.run_id")
          .select("s.output")
          .where("s.id", "=", stepId)
          .where("r.thread_id", "=", threadId),
      );
      return r?.output == null ? undefined : r.output;
    },
    /** A step's full output with the chat it was made in, for a reader that checks that chat itself. */
    outputIn(stepId: string): { output: string; thread_id: string } | undefined {
      const r = one(
        qb
          .selectFrom("steps as s")
          .innerJoin("runs as r", "r.id", "s.run_id")
          .select(["s.output", "r.thread_id"])
          .where("s.id", "=", stepId),
      );
      return r?.output == null ? undefined : { output: r.output, thread_id: r.thread_id };
    },
    /**
     * Tool calls in these threads whose tool or arguments hold every word, newest first. Results are outside text.
     * `excludeRuns` (already in a model's view) are dropped before the limit. The word index picks at most
     * SEARCH_CANDIDATES of the newest calls, then their arguments are checked as they are written.
     */
    searchSteps(words: string[], threadIds: string[], limit = 10, excludeRuns: string[] = []): StepHit[] {
      const phrases = words.map((w) => w.match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length);
      if (phrases.length < words.length || !words.length || !threadIds.length) return [];
      const match = phrases.map((t) => `"${t.join(" ")}"*`).join(" ");
      const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const holds = raw.join(
        words.map((w) => raw`(s.tool || ' ' || s.args) like ${like(w)} escape '\\'`),
        raw` and `,
      );
      const visible = excludeRuns.length
        ? raw`and x.run_id not in (select value from json_each(${JSON.stringify(excludeRuns)}))`
        : raw``;
      return all({
        compile: () =>
          raw<Omit<StepHit, "state" | "result"> & { state: string; result: string | null }>`
          with c as (
            select x.n, x.id from steps_fts f join steps_n x on x.n = f.rowid
            where steps_fts match ${match} and x.thread_id in (select value from json_each(${JSON.stringify(threadIds)}))
            ${visible}
            order by f.rowid desc limit ${SEARCH_CANDIDATES}
          )
          select s.run_id, r.thread_id, r.agent_id, s.tool, s.args, s.state, s.result, s.started_at
          from c join steps s on s.id = c.id join runs r on r.id = s.run_id
          where ${holds}
          order by c.n desc limit ${limit}
        `.compile(qb),
      }).map((r) => ({ ...r, state: r.state as StepState, result: r.result ?? undefined }));
    },
    /** Whether a chat's turns called a tool after `at`, other than these. */
    workedSince(threadId: string, at: string, except: readonly string[]): boolean {
      return Boolean(
        one(
          qb
            .selectFrom("steps")
            .innerJoin("runs", "runs.id", "steps.run_id")
            .select("steps.call_id")
            .where("runs.thread_id", "=", threadId)
            .where("steps.started_at", ">", at)
            .where("steps.tool", "not in", except)
            .limit(1),
        ),
      );
    },
    steps(runId: string): Step[] {
      return all(qb.selectFrom("steps").selectAll().where("run_id", "=", runId).orderBy("seq")).map((r) => ({
        call_id: r.call_id,
        tool: r.tool,
        args: JSON.parse(r.args) as Record<string, unknown>,
        effect: r.effect,
        state: r.state as StepState,
        result: r.result == null ? undefined : r.result,
      }));
    },
  };
  return repo;
}
