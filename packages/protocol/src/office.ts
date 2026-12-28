// The office: tasks and commitments, routines and the attention tray (extensions: extensions.ts).

import { z } from "zod";
import { AlarmOn } from "./alarms.ts";
import { ErrandPlace } from "./car.ts";
import { Autonomy, Id, ModelChoice, RunFailure, RunState } from "./domain.ts";
import { schemaFields } from "./schema-fields.ts";

/**
 * A task: work someone owns, in a board column, with its history as events and its conversation as a thread (a
 * comment that @mentions an agent runs a turn of that agent there). `done` and `dropped` are states, not columns.
 */
export const TaskState = z.enum(["open", "done", "dropped"]);
export type TaskState = z.infer<typeof TaskState>;
export const TaskColumn = z.object(
  schemaFields({
    id: () => z.string(),
    label: () => z.string(),
  }),
);
/** A task, a commitment with someone (who owes whom), or an errand: something small to do on the way. */
export const TaskKind = z.enum(["task", "commitment", "errand"]);
export type TaskKind = z.infer<typeof TaskKind>;
export const TaskPriority = z.enum(["low", "normal", "high", "urgent"]);
export type TaskPriority = z.infer<typeof TaskPriority>;
export const TaskTag = z.string().trim().min(1).max(32);
/** How a commitment ended: kept, missed (its date passed undelivered) or dropped (released by agreement). */
export const CommitmentOutcome = z.enum(["kept", "missed", "dropped"]);
export type CommitmentOutcome = z.infer<typeof CommitmentOutcome>;
/** A task's too: it expired, the owner never answered what it waited for (DECISIONS.md#d-333). */
export const TaskOutcome = z.enum([...CommitmentOutcome.options, "expired"]);
export type TaskOutcome = z.infer<typeof TaskOutcome>;
/** What the owner said that asked for a task or changed it, word for word, and which agent passed it on. */
export const TaskAsked = z.object(
  schemaFields({
    text: () => z.string(),
    at: () => z.string(),
    by: () => z.string(),
    message_id: () => z.string().optional(),
    thread_id: () => z.string().optional(),
  }),
);
export type TaskAsked = z.infer<typeof TaskAsked>;
export type TaskColumn = z.infer<typeof TaskColumn>;
/** What outside content a proposal's turn read: a web page or the browser, mail, a contact's message, an outside app. */
export const ProposalFrom = z.enum(["web", "mail", "contact", "app"]);
export type ProposalFrom = z.infer<typeof ProposalFrom>;
/** What a task's icon shows; the app picks its look. */
export const TaskIcon = z.enum([
  "list",
  "image",
  "box",
  "mail",
  "chart",
  "calendar",
  "code",
  "search",
  "document",
  "money",
  "people",
  "travel",
  "home",
  "cart",
  "phone",
  "globe",
]);
export type TaskIcon = z.infer<typeof TaskIcon>;
/** What backs a stage: a chat or one of its messages, a file, a routine (its id), or a web page (its address). */
export const TaskStageLink = z.object(
  schemaFields({
    kind: () => z.enum(["thread", "message", "media", "routine", "url"]),
    ref: () => z.string(),
    label: () => z.string(),
  }),
);
export type TaskStageLink = z.infer<typeof TaskStageLink>;
/** One stage of a task: what it is, where it stands and what shows it (DECISIONS.md#d-326). */
export const TaskStage = z.object(
  schemaFields({
    id: () => Id,
    title: () => z.string(),
    note: () => z.string().optional(),
    state: () => z.enum(["pending", "doing", "done"]),
    evidence: () => z.array(TaskStageLink),
    /** Unset on a stage kept from an older plan whose time was not recorded. */
    updated_at: () => z.string().optional(),
    done_at: () => z.string().optional(),
  }),
);
export type TaskStage = z.infer<typeof TaskStage>;
export const Task = z.object(
  schemaFields({
    id: () => Id,
    project_id: () => Id.optional(),
    title: () => z.string(),
    /** For people; what an agent should do goes in the comments. */
    description: () => z.string(),
    status: () => z.string(),
    state: () => TaskState,
    kind: () => TaskKind,
    /**
     * The owner's list it goes in, worked out by the core: what an agent keeps, an idea (saved, or an agent's proposal),
     * an errand, or a commitment (promised to or by a person, or a reminder with a date and no agent) (DECISIONS.md#d-326).
     */
    list: () => z.enum(["tasks", "ideas", "errands", "commitments"]).optional(),
    /** Where it stands, worked out by the core: `waiting` is for the owner, `queued` for its agent's turn. */
    view: () => z.enum(["waiting", "working", "queued", "scheduled", "paused", "closed"]).optional(),
    /** An errand: where it can be done (the kinds of shop, a brand, or one fixed place). */
    place: () => ErrandPlace.optional(),
    priority: () => TaskPriority,
    tags: () => z.array(z.string()),
    /** The agent working on it. */
    assignee: () => Id.optional(),
    /** The hat its agent works it with: the id of the agent that was (DECISIONS.md#d-322). */
    hat: () => Id.optional(),
    parent_id: () => Id.optional(),
    thread_id: () => Id,
    /** Waiting for the owner (a decision, an answer). */
    awaits_owner: () => z.boolean(),
    due_at: () => z.string().optional(),
    /** When the owner is reminded; without it, when the task is due. */
    remind_at: () => z.string().optional(),
    /** When its work starts: an assigned task waits until then (unset: at once). */
    start_at: () => z.string().optional(),
    /** It follows something for days and ends then, with what it found (DECISIONS.md#d-335). */
    active_until: () => z.string().optional(),
    /** When its agent looks again, between two looks of an active task. */
    look_at: () => z.string().optional(),
    /** Who checks it in review: "owner" or an agent's id. */
    reviewer: () => z.string().optional(),
    /** Where the work must arrive: the result someone checks to call it done, in a line or two. */
    goal: () => z.string().optional(),
    /** The owner's own words behind it, oldest first, kept by the core from the turns an agent created or changed it in. */
    asked: () => z.array(TaskAsked).optional(),
    /** The plan its agent keeps: steps, what is done, what is next (Markdown). It outlives any chat's summaries. */
    plan: () => z.string().optional(),
    /** Where it stands, in a line or two its agent keeps current. */
    summary: () => z.string().optional(),
    icon: () => TaskIcon.optional(),
    /** The owner stopped it then: nothing starts on it until they let it go on. */
    paused_at: () => z.string().optional(),
    /** How many of its stages are in each state; absent without stages. */
    stage_counts: () =>
      z.object({ pending: z.number().int(), doing: z.number().int(), done: z.number().int() }).optional(),
    /** An agent proposed it: it waits for the owner to accept it (tasks.update proposed:false) before work starts. */
    proposed: () => z.boolean().optional(),
    /** Recorded proposer; absent for proposals whose provenance is unknown. */
    proposed_by: () => z.string().optional(),
    proposal_intent: () => z.enum(["work", "capture"]).optional(),
    /**
     * The proposal came from a turn that read outside content, and from what: a web page or the browser, mail, a
     * contact's message, or an outside app (DECISIONS.md#d-322).
     */
    proposal_from: () => ProposalFrom.optional(),
    /** The model the owner picked for its turns, over its agents' own (tasks.update; the owner only). */
    model_choice: () => ModelChoice.optional(),
    /** The mode the owner picked for its turns, never above what its project allows for writes (DECISIONS.md#d-322). */
    mode: () => Autonomy.optional(),
    /** A commitment: the person on the other side, and who owes it (the owner promised it, or the person did). */
    person_id: () => Id.optional(),
    person_name: () => z.string().optional(),
    owed_by: () => z.enum(["owner", "person"]).optional(),
    /** A closed commitment: how it ended. */
    outcome: () => TaskOutcome.optional(),
    /** How many times its date was moved by agreement with the person. */
    renegotiated: () => z.number().int(),
    /** Who created it: "owner" or an agent's id. */
    created_by: () => z.string(),
    created_at: () => z.string(),
    updated_at: () => z.string(),
    /** Last time anything happened: an edit, a comment, a turn. */
    /** How many chats its agents worked it in (each agent that took it has one). */
    chats: () => z.number().int().nonnegative().default(0),
    /** The agents that took part: its agent, those with a chat for it and the teammates asked on it. */
    agents: () => z.array(z.string()).optional(),
    activity_at: () => z.string(),
  }),
);
export type Task = z.infer<typeof Task>;
export const TaskEvent = z.object(
  schemaFields({
    at: () => z.string(),
    op: () => z.enum(["create", "update", "move", "assign", "comment", "done", "drop", "reopen", "renegotiate"]),
    by: () => z.string(),
    data: () => z.record(z.string(), z.unknown()).default({}),
  }),
);
export type TaskEvent = z.infer<typeof TaskEvent>;

/**
 * What a task waits on the owner for: a question any words of theirs answer, a card only they answer (an approval, a
 * sign-in), or a hold set by hand. `text` is empty when nobody said why.
 */
export const TaskWaiting = z.object(
  schemaFields({
    kind: () => z.enum(["question", "card", "hold"]),
    text: () => z.string(),
    at: () => z.string(),
    input: () => Id.optional(),
    /** The chat that holds its card; for a hold, the one it was set from. */
    thread: () => Id.optional(),
    /** Who waits there and reads what the owner writes in that chat: an agent at work on the task. */
    agent: () => Id.optional(),
    options: () => z.array(z.string()).optional(),
  }),
);
export type TaskWaiting = z.infer<typeof TaskWaiting>;

/** One line of what was done on a task (tasks.work): a step an agent ran, words it wrote, or a stage that moved. */
export const TaskWorkEntry = z.object(
  schemaFields({
    id: () => z.string(),
    at: () => z.string(),
    kind: () => z.enum(["step", "said", "stage"]),
    /** Who did it: an agent's id, or "owner". */
    by: () => z.string(),
    /** The step's title, the words (cut) or the stage's title. */
    text: () => z.string(),
    /** Step: its tool, for its icon, and how it went. */
    tool: () => z.string().optional(),
    status: () => z.enum(["running", "ok", "error"]).optional(),
    /** Stage: where it was left. */
    state: () => z.enum(["pending", "doing", "done"]).optional(),
  }),
);
export type TaskWorkEntry = z.infer<typeof TaskWorkEntry>;

/** One thing a task's delivery carried: a picture, a file, a video, or the changes it left in a folder. */
export const TaskEvidence = z.object(
  schemaFields({
    kind: () => z.enum(["image", "file", "video", "changes"]),
    name: () => z.string(),
    media_id: () => z.string().optional(),
    /** Changes: how many files. */
    files: () => z.number().int().optional(),
  }),
);
export type TaskEvidence = z.infer<typeof TaskEvidence>;

/** When a routine runs: a five-field cron (local time), every N minutes, once, or only by hand. */
export const Schedule = z.discriminatedUnion("kind", [
  z.object(
    schemaFields({
      kind: () => z.literal("cron"),
      cron: () => z.string().trim().min(9).max(120),
    }),
  ),
  z.object(
    schemaFields({
      kind: () => z.literal("every"),
      minutes: () =>
        z
          .number()
          .int()
          .min(5)
          .max(60 * 24 * 31),
    }),
  ),
  z.object(
    schemaFields({
      kind: () => z.literal("once"),
      at: () => z.string().max(40),
    }),
  ),
  z.object(
    schemaFields({
      kind: () => z.literal("manual"),
    }),
  ),
]);
export type Schedule = z.infer<typeof Schedule>;

/** One run of a routine: its own conversation, and whether the owner was told (false = nothing worth saying). */
export const RoutineRun = z.object(
  schemaFields({
    run_id: () => Id,
    thread_id: () => Id,
    state: () => RunState,
    started_at: () => z.string(),
    ended_at: () => z.string().optional(),
    delivered: () => z.boolean().optional(),
    /** false: the pre-command's result said not to call the model, so the run spent no tokens. */
    model_called: () => z.boolean().optional(),
    /**
     * Which version of the routine's instructions it ran (routines.runs): 1 for the oldest listed, one more each time
     * the instructions differ from the run before.
     */
    prompt_version: () => z.number().int().min(1).optional(),
    /** A failed run: why, as a kind (see RunFailure). */
    failure: () => RunFailure.optional(),
  }),
);
export type RoutineRun = z.infer<typeof RoutineRun>;

/** When a routine with a pre-command calls its model: always, only if it printed something, only if it failed, never. */
export const CallModel = z.enum(["always", "output", "succeeds", "fails", "never"]);
export type CallModel = z.infer<typeof CallModel>;

/**
 * What a routine does: its agent answers the prompt; or the prompt itself is sent to the owner as it is (a message,
 * `{{pre_output}}` filled with the pre-command's output, no model); or only its pre-command runs (a shell job).
 */
/** Its agent answers the prompt; a message is sent as written; only its command runs; its agent watches the owner's
 * work (late tasks, commitments, quiet projects) and is called only when something new shows up; its agent tells
 * the owner, in one message, what the other agents' routines and notices had for them (called only when there is). */
export const RoutineAction = z.enum(["agent", "message", "shell", "watch", "relay"]);
export type RoutineAction = z.infer<typeof RoutineAction>;

/**
 * How a routine's runs act, over its agent's own mode: ask before every change, Auto, or Total (nothing waits for the
 * owner). Absent: the agent's own mode. It never reaches the agent's other chats (DECISIONS.md#d-223).
 */
export const RoutineAutonomy = z.enum(["manual", "auto", "total", "plan"]);
export type RoutineAutonomy = z.infer<typeof RoutineAutonomy>;

/** Work an agent does on its own on a schedule; the owner hears back only when there is something to say. */
export const Routine = z.object(
  schemaFields({
    id: () => Id,
    name: () => z.string(),
    project_id: () => Id.optional(),
    agent_id: () => Id,
    schedule: () => Schedule,
    action: () => RoutineAction.default("agent"),
    prompt: () => z.string(),
    /** Shell run in the project's folder before the agent; its output reaches the prompt as outside data. */
    pre_command: () => z.string().optional(),
    /** Shell run after the agent, with $APX_LLM_OUTPUT, $APX_STATUS, $APX_SKIPPED and $APX_PRE_OUTPUT. */
    post_command: () => z.string().optional(),
    call_model: () => CallModel.default("always"),
    /** Its news always arrives (a morning or evening brief): never counted in the daily cap nor held by quiet hours. */
    anchor: () => z.boolean().default(false),
    /** Model calls each run may make before it must answer; absent: what any run no one watches gets. */
    max_steps: () => z.number().int().optional(),
    /** How its runs act, over the agent's own mode; absent: the agent's own. */
    autonomy: () => RoutineAutonomy.optional(),
    /** Seeded by a profile ("secretary:day-open"): the profile keeps its schedule, and can restore its prompt. */
    origin: () => z.string().optional(),
    enabled: () => z.boolean(),
    next_run_at: () => z.string().optional(),
    last_run_at: () => z.string().optional(),
    last: () => RoutineRun.optional(),
    created_at: () => z.string(),
    updated_at: () => z.string(),
  }),
);
export type Routine = z.infer<typeof Routine>;

/** Text in the owner's languages: `en` always, others when the author wrote them. */
export const Localized = z
  .object(
    schemaFields({
      en: () => z.string().max(400),
    }),
  )
  .catchall(z.string().max(400));
export type Localized = z.infer<typeof Localized>;

const ProfileKey = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);

/**
 * One setting a profile asks for. `schedule` is a five-field cron shown as a time and days; `choice` options may
 * carry a line for the prompt block (`prompt`), put where the block says `{{key}}`.
 */
export const ProfileField = z.object(
  schemaFields({
    key: () => ProfileKey,
    type: () => z.enum(["schedule", "number", "text", "command", "choice"]),
    label: () => Localized,
    help: () => Localized.optional(),
    default: () => z.union([z.string().max(2000), z.number()]),
    /** Numbers: bounds and what they count ("hours", "days"). */
    min: () => z.number().optional(),
    max: () => z.number().optional(),
    unit: () => z.enum(["hours", "days", "minutes"]).optional(),
    options: () =>
      z
        .array(
          z.object(
            schemaFields({
              value: () => z.string().max(60),
              label: () => Localized,
              prompt: () => z.string().max(500).optional(),
            }),
          ),
        )
        .max(10)
        .optional(),
  }),
);
export type ProfileField = z.infer<typeof ProfileField>;

/**
 * A routine a profile keeps on the super-agent. Its schedule may name a setting: a cron `"{{day_open}}"`, or every
 * `hours: "{{watch_every_h}}"`; `pre_command` too (`"{{calendar_command}}"`).
 */
export const ProfileRoutine = z.object(
  schemaFields({
    key: () => z.string().regex(/^[a-z][a-z0-9_-]{0,40}$/),
    name: () => Localized,
    /** v1's names for the same routine: an imported one is adopted instead of doubled. */
    v1: () => z.array(z.string()).default([]),
    action: () => z.enum(["agent", "watch", "message", "relay"]).default("agent"),
    anchor: () => z.boolean().default(false),
    schedule: () =>
      z.discriminatedUnion("kind", [
        z.object(
          schemaFields({
            kind: () => z.literal("cron"),
            cron: () => z.string().max(120),
          }),
        ),
        z.object(
          schemaFields({
            kind: () => z.literal("every"),
            hours: () =>
              z.union([
                z
                  .number()
                  .min(1)
                  .max(24 * 31),
                z.string().max(60),
              ]),
          }),
        ),
      ]),
    prompt: () => z.string().min(1).max(8000),
    pre_command: () => z.string().max(2000).optional(),
  }),
);
export type ProfileRoutine = z.infer<typeof ProfileRoutine>;

/**
 * A profile: what the super-agent is for (a chief of staff, a focus coach…), as data. Its block joins the
 * super-agent's system prompt, its routines are seeded and kept in step, its settings feed both and the watch's
 * thresholds (`waiting_hours`, `commitment_lead_hours`, `stale_project_days`, when it has them).
 * See DECISIONS.md#d-037
 */
export const ProfileManifest = z.object(
  schemaFields({
    id: () => z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
    name: () => Localized,
    description: () => Localized,
    version: () => z.string().max(20).default("1.0.0"),
    /** English, for the system prompt; `{{key}}` takes a setting (a choice's own prompt line). */
    prompt: () => z.string().max(6000).default(""),
    settings: () => z.array(ProfileField).max(30).default([]),
    routines: () => z.array(ProfileRoutine).max(12).default([]),
  }),
);
export type ProfileManifest = z.infer<typeof ProfileManifest>;

export const ProfileInfo = ProfileManifest.extend(
  schemaFields({
    /** "apx": ships with APX; "owner": installed from a folder. */
    source: () => z.enum(["apx", "owner"]),
  }),
);
export type ProfileInfo = z.infer<typeof ProfileInfo>;

/** The profile the super-agent runs (none: it only answers), with the owner's values for its settings. */
export const ActiveProfile = z.object(
  schemaFields({
    id: () => z.string().nullable().default(null),
    values: () => z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  }),
);
export type ActiveProfile = z.infer<typeof ActiveProfile>;

/** What a notice in the attention tray is about. */
export const NotificationKind = z.enum(["input", "task", "due", "routine", "channel", "agent", "run"]);
export type NotificationKind = z.infer<typeof NotificationKind>;

/**
 * Something that wants the owner: an agent waiting for their OK, a task waiting for them, a routine's news, a channel
 * matter, a turn that ended or failed in a chat they were not looking at. `title` names the subject (an agent, a task, a routine); the screen says what kind of thing it is.
 */
export const Notification = z.object(
  schemaFields({
    id: () => Id,
    kind: () => NotificationKind,
    level: () => z.enum(["info", "warn", "error"]),
    title: () => z.string(),
    body: () => z.string(),
    thread_id: () => Id.optional(),
    /** The input, task, run or request it is about. */
    ref: () => z.string().optional(),
    /** An alarm: these devices ring, whatever the owner chose for other notices; the rest only list it. */
    rings: () => AlarmOn.optional(),
    /** An alarm: it goes on sounding until the owner stops it. Without it, `rings` sounds once. */
    insist: () => z.boolean().optional(),
    created_at: () => z.string(),
    read_at: () => z.string().optional(),
  }),
);
export type Notification = z.infer<typeof Notification>;

/** What an outside app (Claude Code, Codex…) holding a client token may do. */
export const ClientScope = z.enum(["chat", "browser"]);
export type ClientScope = z.infer<typeof ClientScope>;

/** An outside app the owner connected: it acts as a model, never as the owner, and only within its scopes. */
export const ApiClient = z.object(
  schemaFields({
    id: () => Id,
    name: () => z.string(),
    scopes: () => z.array(ClientScope),
    created_at: () => z.string(),
    last_used_at: () => z.string().optional(),
  }),
);
export type ApiClient = z.infer<typeof ApiClient>;
