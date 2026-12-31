import { z } from "zod";
import { AutoDecisionNote } from "./auto-decisions.ts";
import { AppointmentMinutes, ChannelHours, ChannelResearch, ChannelSites } from "./domain-accounts.ts";
import { ApprovalScope, DeletionCard, FileChange, InputKind, InputState } from "./domain-approvals.ts";
import { Id } from "./domain-projects.ts";
import { RunEndReason, RunState, WritePolicy } from "./domain-threads.ts";
import { schemaFields } from "./schema-fields.ts";

/**
 * Something the owner can connect, offered by an agent for what they asked: an integration (an account like Figma or
 * GitHub, Resources › Integrations) or a channel (an app like WhatsApp, the Channels screen). `coming`: not yet.
 */
export const ConnectOffer = z.object(
  schemaFields({
    kind: () => z.enum(["integration", "channel"]),
    id: () => z.string(),
    label: () => z.string(),
    description: () => z.string(),
    coming: () => z.boolean().optional(),
  }),
);
export type ConnectOffer = z.infer<typeof ConnectOffer>;

/** Where a document's file is in its chat: a path in the chat's folder, or (`scratch`) in its temp folder. */
export const DocumentSource = z.object(
  schemaFields({
    path: () => z.string().max(1000),
    scratch: () => z.boolean().optional(),
  }),
);
export type DocumentSource = z.infer<typeof DocumentSource>;

/** Where one agent call of a workflow is. */
export const WorkflowStepState = z.enum(["pending", "working", "done", "skipped", "failed", "canceled"]);
export type WorkflowStepState = z.infer<typeof WorkflowStepState>;

/** A workflow as the owner sees it: its phases, each agent's state, and how it ended (DECISIONS.md#d-273). */
export const WorkflowView = z.object(
  schemaFields({
    name: () => z.string().max(80),
    state: () => z.enum(["running", "done", "failed", "stopped"]),
    done: () => z.number().int().nonnegative(),
    total: () => z.number().int().nonnegative(),
    phases: () =>
      z.array(
        z.object(
          schemaFields({
            title: () => z.string().max(60),
            steps: () =>
              z.array(
                z.object(
                  schemaFields({
                    key: () => z.string().max(80),
                    label: () => z.string().max(200),
                    state: () => WorkflowStepState,
                    thread_id: () => Id.optional(),
                    agent_id: () => Id.optional(),
                    /** A worker's name, when a worker does this step. */
                    worker: () => z.string().max(40).optional(),
                    ms: () => z.number().int().nonnegative().optional(),
                    error: () => z.string().max(300).optional(),
                  }),
                ),
              ),
          }),
        ),
      ),
    /** The start of the result, once it ended. */
    result: () => z.string().max(4000).optional(),
    /** Why it stopped or failed. */
    reason: () => z.string().max(300).optional(),
  }),
);
export type WorkflowView = z.infer<typeof WorkflowView>;

/** What a card asking before work apart does once answered (DECISIONS.md#d-322). */
export const WorkOfferChoice = z.enum(["ask", "start", "here"]);
export type WorkOfferChoice = z.infer<typeof WorkOfferChoice>;

/**
 * The owner's "Don't ask again", per kind of work apart from Home: ask on a card (default), always start it, or always
 * do it in the chat. Always start never covers a turn that read outside content or follows no order of theirs.
 */
export const WorkOfferPrefs = z.object(
  schemaFields({
    session: () => WorkOfferChoice.default("ask"),
    task: () => WorkOfferChoice.default("ask"),
  }),
);
export type WorkOfferPrefs = z.infer<typeof WorkOfferPrefs>;

/**
 * Work apart the owner did not ask for, asked on a card in Home: "Start this in its own session?" (`session`) or
 * "Start this as a task in <project>?" (`task`). Answered with `offers.answer` (DECISIONS.md#d-322).
 */
export const WorkOffer = z.object(
  schemaFields({
    type: () => z.literal("work_offer"),
    offer_id: () => Id,
    kind: () => z.enum(["session", "task"]),
    /** The work's title, one line. */
    title: () => z.string().max(200),
    /** Who would do the work; absent on a task nobody is on yet (New task then asks who, as accepting a proposal does). */
    agent_id: () => Id.optional(),
    project_id: () => Id.optional(),
    /**
     * `offered` waits for the owner; `started` began it (`thread_id` is its chat); `here` is done in this chat;
     * `closed`: its task was closed on the board before an answer.
     */
    state: () => z.enum(["offered", "started", "here", "closed"]),
    /** The chat the work runs in, once started: the session, or the task's chat. */
    thread_id: () => Id.optional(),
    /** Session: the offered hat, separate from the brief. A task keeps its own hat. */
    hat: () => Id.optional(),
    /** Session: the brief the agent wrote, shown when the owner opens the card and sent to the session as is. */
    brief: () => z.string().max(50_000).optional(),
    /** Session: the turn that offered it read outside content; the brief reaches the session marked so. */
    untrusted: () => z.literal(true).optional(),
    /** Session: an outside engine, its model, folder and write, as the agent asked (write is capped again on start). */
    engine: () => z.string().max(80).optional(),
    model: () => z.string().max(200).optional(),
    cwd: () => z.string().max(1024).optional(),
    write: () => WritePolicy.optional(),
    /** Task: the proposed task it starts, whose description is the brief. */
    task_id: () => Id.optional(),
    /** Task: its `updated_at` when offered. A task changed since starts only from the card shown again. */
    task_updated_at: () => z.string().max(40).optional(),
  }),
);
export type WorkOffer = z.infer<typeof WorkOffer>;

/**
 * How an account will answer people, proposed in the chat that sets it up: what goes alone, what asks the owner first,
 * and what is not possible. Nothing of it applies until the owner turns it on (`channels.setup.apply`).
 */
export const ChannelPlan = z.object(
  schemaFields({
    type: () => z.literal("channel_plan"),
    plan_id: () => Id,
    /** The account it is for, by its id. */
    channel: () => z.string(),
    /** `offered` waits for the owner; `on` was turned on; `closed`: another one took its place. */
    state: () => z.enum(["offered", "on", "closed"]),
    /** The account's settings it was made on: changed since, the agent proposes again. */
    base: () => z.string(),
    /** Tools of connected services, or made by the owner (`service` "own"). */
    does: () =>
      z
        .array(
          z.object(
            schemaFields({
              service: () => z.string(),
              service_name: () => z.string(),
              tool: () => z.string(),
              title: () => z.string(),
              /** The tool as it was when proposed: one that changed since is not turned on. */
              seen: () => z.string(),
              reads: () => z.boolean(),
              mode: () => z.enum(["alone", "ask"]),
              /** Whose things it shows or changes; none when the owner has to say it. */
              whose: () => z.enum(["public", "own"]).optional(),
              /** `ready` goes on with the plan; `look`: the owner decides something of it first; `on`. */
              state: () => z.enum(["ready", "look", "on"]),
            }),
          ),
        )
        .max(20),
    appointments: () =>
      z
        .object(
          schemaFields({
            /** `book` puts them on the owner's calendar; `note` leaves them for the owner to confirm. */
            how: () => z.enum(["book", "note"]),
            minutes: () => AppointmentMinutes.optional(),
            hours: () => ChannelHours.optional(),
            /** The owner's calendar is not connected yet. */
            no_calendar: () => z.literal(true).optional(),
          }),
        )
        .optional(),
    /** What it will know and how it will act there, whole: they take the place of what the account has. */
    knowledge: () => z.string().max(12_000).optional(),
    rules: () => z.string().max(2000).optional(),
    /** Looking things up on the web for people: who may ask for it, and on which sites (none: any). */
    web: () => z.object(schemaFields({ who: () => ChannelResearch, sites: () => ChannelSites.optional() })).optional(),
    /** In its groups and channels it answers only when called: by an @mention, a reply, or one of these names. */
    called_by: () => z.object({ names: z.array(z.string().min(1).max(40)).max(10) }).optional(),
    /** Instagram's comments: `ask` drafts each reply for the owner to publish, `alone` publishes it, `keep` answers none. */
    comments: () => z.enum(["ask", "alone", "keep"]).optional(),
    cannot: () => z.array(z.object({ what: z.string().max(200), why: z.string().max(300).optional() })).max(12),
  }),
);
export type ChannelPlan = z.infer<typeof ChannelPlan>;

/**
 * A hat an agent wrote for the owner, or its change to one of theirs, whole. It exists once the owner saves it from the
 * card (`hats.accept`).
 */
export const HatPlan = z.object(
  schemaFields({
    type: () => z.literal("hat_plan"),
    plan_id: () => Id,
    /** `offered` waits for the owner; `saved` is one of their hats; `closed`: another version took its place. */
    state: () => z.enum(["offered", "saved", "closed"]),
    /** The hat it changes; once saved, the hat it is. */
    hat: () => z.string().optional(),
    /** That hat as it was read: one the owner changed since is proposed again. */
    base: () => z.string().optional(),
    name: () => z.string(),
    description: () => z.string(),
    instructions: () => z.string(),
    skills: () => z.array(z.string()),
    prefer_skills: () => z.boolean().optional(),
    model: () => z.string().optional(),
    shape: () => z.string(),
    /** The project that uses it from then on. */
    project: () => z.object({ id: z.string(), name: z.string() }).optional(),
    /** All of them, when several do; `project` is the first. */
    projects: () => z.array(z.object({ id: z.string(), name: z.string() })).optional(),
    /** The owner had asked for it: once saved, its agent goes on with the rest of what they asked. */
    goes_on: () => z.boolean().optional(),
  }),
);
export type HatPlan = z.infer<typeof HatPlan>;

/** What an agent did to the owner's hats in one turn, besides the ones it wrote: each hat once, as it was left. */
export const HatList = z.object(
  schemaFields({
    type: () => z.literal("hat_list"),
    items: () =>
      z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          did: z.enum(["added", "changed", "on", "off", "removed"]),
          /** The project whose own hat it is. */
          project: z.string().optional(),
          look: z.object({ shape: z.string() }).optional(),
        }),
      ),
  }),
);
export type HatList = z.infer<typeof HatList>;

/** What the UI shows. The model's own transcript is stored separately (two projections of one log). */
const KnownPart = z.discriminatedUnion("type", [
  z.object(
    schemaFields({
      type: () => z.literal("text"),
      text: () => z.string(),
      /** Exact suffixes appended by attachment ingestion; text remains the original model/history input. */
      attachment_notes: () => z.array(z.string()).optional(),
      /** A task consult's reply, kept as words for history readers and as a traced event for operators. */
      response: () =>
        z
          .object(
            schemaFields({
              thread_id: () => Id,
              run_id: () => Id,
              task_id: () => Id,
              title: () => z.string(),
              state: () => RunState,
              end_reason: () => RunEndReason.optional(),
              issue: () => z.enum(["no_answer", "actions_failed"]).optional(),
              /** The steps that failed (their titles), when some of its actions did. */
              failed: () => z.array(z.string().max(200)).max(5).optional(),
              project_id: () => Id.optional(),
            }),
          )
          .optional(),
    }),
  ),
  HatList,
  z.object(
    schemaFields({
      type: () => z.literal("tool"),
      call_id: () => z.string(),
      tool: () => z.string(),
      title: () => z.string(),
      status: () => z.enum(["running", "ok", "error"]),
      detail: () => z.string().optional(),
      /** The whole `detail`'s length when this copy holds only its start (threads.get with `trim`). */
      detail_size: () => z.number().int().nonnegative().optional(),
      /** How long it took, once it ended. */
      ms: () => z.number().int().nonnegative().optional(),
      /** In Auto, what was decided about what it deletes (DECISIONS.md#d-281). */
      auto_decision: () => AutoDecisionNote.optional(),
      /** The task it read or changed; the owner opens it from the answer. */
      task: () => Id.optional(),
      /** The owner's own words it handed to that task, as they wrote them. */
      passed: () => z.string().optional(),
    }),
  ),
  z.object(
    schemaFields({
      type: () => z.literal("surface"),
      surface_id: () => Id,
      version: () => z.number().int(),
      title: () => z.string(),
    }),
  ),
  z.object(
    schemaFields({
      type: () => z.literal("subthread"),
      thread_id: () => Id,
      agent_id: () => Id,
      title: () => z.string(),
      state: () => RunState,
      /** The actual question, separate from the private instructions passed to the callee. */
      question: () => z.string().max(2000).optional(),
      /** What it answered (the whole report, up to a few thousand characters). */
      summary: () => z.string().optional(),
      /** A worker's name: a throwaway helper the caller started for this task (agent_id is then the caller's own). */
      worker: () => z.string().optional(),
      /** An outside engine's own session the caller started: the engine answers in it, agent_id is the caller's own. */
      engine: () => z.string().max(80).optional(),
      /** How long it worked, once it ended. */
      ms: () => z.number().int().nonnegative().optional(),
      /** Why it ended, once it did (a completed run that ran out of steps is not a finished one). */
      end_reason: () => RunEndReason.optional(),
      /** Who asked, when it is not the message's author (a consult on a task): an agent's id, or "owner". */
      asked_by: () => z.string().optional(),
      /** A completed run that did not go well: it gave no answer, or some of its actions failed. */
      issue: () => z.enum(["no_answer", "actions_failed"]).optional(),
      /** The steps that failed (their titles), when some of its actions did. */
      failed: () => z.array(z.string().max(200)).max(5).optional(),
      /** Its answer waits for the others asked in the same turn: how many of them are in (DECISIONS.md#d-194). */
      held: () =>
        z
          .object(
            schemaFields({
              got: () => z.number().int().nonnegative(),
              of: () => z.number().int().positive(),
            }),
          )
          .optional(),
    }),
  ),
  z.object(
    schemaFields({
      type: () => z.literal("browser"),
      /** Where the tab is when it is not APX's own browser: the isolated computer, or the owner's Chrome. */
      environment: () => z.enum(["vm", "chrome"]).optional(),
      tab: () => z.string(),
      url: () => z.string(),
      title: () => z.string(),
      state: () => z.enum(["agent", "handoff", "user", "done"]),
      reason: () => z.string().optional(),
      /** The last picture of the tab the agent looked at in this turn, with the page's title then. */
      shot: () => z.object(schemaFields({ media_id: () => Id, title: () => z.string().max(300) })).optional(),
    }),
  ),
  /** An image: one from the web (`url`) or one APX made (`media_id`, its bytes from media.get). */
  z.object(
    schemaFields({
      type: () => z.literal("image"),
      url: () => z.string().optional(),
      media_id: () => Id.optional(),
      mime: () => z.string().optional(),
      /** The tool call that generated this picture, scoped to its run, including across split messages. */
      tool_call_id: () => z.string().optional(),
      alt: () => z.string().default(""),
      /** Its file was removed from this computer to free space (Settings › Storage): the message stays. */
      removed_at: () => z.string().optional(),
    }),
  ),
  /** Recorded or synthesized speech; the bytes come from media.get. */
  z.object(
    schemaFields({
      type: () => z.literal("audio"),
      media_id: () => Id,
      mime: () => z.string(),
      transcript: () => z.string().optional(),
      removed_at: () => z.string().optional(),
    }),
  ),
  /** A file from either participant; document snapshots also open in the side panel. */
  z.object(
    schemaFields({
      type: () => z.literal("file"),
      media_id: () => Id,
      name: () => z.string(),
      mime: () => z.string(),
      bytes: () => z.number().int(),
      removed_at: () => z.string().optional(),
      document: () =>
        z
          .object(
            schemaFields({
              title: () => z.string().max(120),
              format: () => z.enum(["markdown", "text"]),
              /** The file it was read from, for files.reveal and files.open. */
              source: () => DocumentSource.optional(),
            }),
          )
          .optional(),
    }),
  ),
  /**
   * What changed in a code thread's folder (uncommitted, per git) when the turn ended; with `edits`, the files the
   * agent wrote in this turn with its file tools.
   */
  z.object(
    schemaFields({
      type: () => z.literal("changes"),
      cwd: () => z.string(),
      edits: () => z.boolean().optional(),
      /** The files are in the chat's temp folder (`cwd`): the agent's scratch work, not changes to the owner's folders. */
      scratch: () => z.boolean().optional(),
      files: () => z.array(FileChange),
      more: () => z.number().int().optional(),
    }),
  ),
  /** The agent waits for the owner: a yes/no on an action, or an answer to a question. Answered with runs.respond. */
  z.object(
    schemaFields({
      type: () => z.literal("input"),
      input_id: () => Id,
      kind: () => InputKind,
      prompt: () => z.string(),
      /** For a confirmation: the tool and a readable summary of its arguments. */
      tool: () => z.string().optional(),
      detail: () => z.string().optional(),
      artifact_draft: () => z.string().uuid().optional(),
      /** An agent's sign-in card: the owner types a username and password for that site (DECISIONS.md#d-264). */
      login: () =>
        z
          .object(
            schemaFields({
              origin: () => z.string(),
              /** The field the agent is at: the username one asks for it, a password one may go without. */
              kind: () => z.enum(["username", "password"]),
            }),
          )
          .optional(),
      /** The tab the agent needs the owner in; they enter it from this card (`browser.enter`, DECISIONS.md#d-348). */
      tab: () =>
        z
          .object(
            schemaFields({
              tab: () => z.string(),
              url: () => z.string(),
              title: () => z.string(),
              /** Where it is when not APX's browser: only the computer shows it. */
              environment: () => z.enum(["vm", "chrome"]).optional(),
            }),
          )
          .optional(),
      browser: () =>
        z
          .object(
            schemaFields({
              origin: () => z.string(),
              title: () => z.string().max(200).optional(),
              tab_number: () => z.number().int().positive().optional(),
              document: () => z.string(),
              path: () => z.string().optional(),
              sha256: () => z.string().optional(),
            }),
          )
          .optional(),
      change: () => FileChange.optional(),
      /** A deletion card: what goes, why and the command, apart (`detail` keeps them as one text). */
      deletion: () => DeletionCard.optional(),
      options: () => z.array(z.string()).optional(),
      /** A question whose options may be picked several at once. */
      multi: () => z.boolean().optional(),
      /** A read outside the agent's folders: the folders it would read (approval_scopes says if they may be kept). */
      folders: () => z.array(z.string()).optional(),
      approval_scopes: () => z.array(ApprovalScope).optional(),
      approval_scope: () => ApprovalScope.optional(),
      state: () => InputState,
      answer: () => z.string().optional(),
    }),
  ),
  /**
   * The skills of this turn: given whole (`loaded`: one named with "/name"), named for the agent to load (`strong`
   * when very close, else `hinted`), and the closest ones weighed (`scored`, with their raw similarity), so the chat
   * can show what went in and what nearly did. Turns before strong existed have none.
   */
  z.object(
    schemaFields({
      type: () => z.literal("skills"),
      engine: () => z.string(),
      loaded: () => z.array(z.string()),
      strong: () => z.array(z.string()).optional(),
      hinted: () => z.array(z.string()),
      scored: () =>
        z.array(
          z.object(
            schemaFields({
              name: () => z.string(),
              sim: () => z.number(),
            }),
          ),
        ),
    }),
  ),
  /**
   * A few answers the agent offers (and, `custom`, one the owner writes); picking one replies with it. `for` says which
   * question of getting to know the owner it answers (setup.onboard): their name, their work, how the agent talks
   * (which also sets its personality), what to help with first. None offered: the owner writes it.
   */
  z.object(
    schemaFields({
      type: () => z.literal("choices"),
      for: () => z.enum(["name", "work", "personality", "help"]),
      options: () =>
        z.array(
          z.object(
            schemaFields({
              label: () => z.string(),
              value: () => z.string(),
            }),
          ),
        ),
      custom: () => z.boolean().optional(),
    }),
  ),
  /**
   * What the agent offers the owner to connect for what they asked (suggest_connection): each opens its form where it
   * is shown. `why`: the agent's line on what it would do with it.
   */
  z.object(
    schemaFields({
      type: () => z.literal("connect"),
      why: () => z.string().optional(),
      offers: () => z.array(ConnectOffer),
    }),
  ),
  /** The agent's plan for this chat's work: steps it marks as it goes (in a task's chat, the task's plan too). */
  z.object(
    schemaFields({
      type: () => z.literal("plan"),
      steps: () =>
        z.array(
          z.object(
            schemaFields({
              step: () => z.string(),
              state: () => z.enum(["pending", "doing", "done"]),
            }),
          ),
        ),
    }),
  ),
  /** A workflow the agent started: its phases, each agent's state, and the result once it ends (DECISIONS.md#d-273). */
  z.object(
    schemaFields({
      type: () => z.literal("workflow"),
      workflow_id: () => Id,
      ...WorkflowView.shape,
    }),
  ),
  /** A Flow an agent made or changed in this turn: the chat shows its drawing and opens it in the editor. */
  z.object(
    schemaFields({
      type: () => z.literal("flow"),
      flow: () => z.string(),
      project: () => z.string(),
      name: () => z.string(),
    }),
  ),
  /**
   * A task an agent proposed in this chat, which waits for the owner to accept or drop it: the chat shows it as a card
   * with both (DECISIONS.md#d-315). `title`: as proposed, while the task itself loads.
   */
  z.object(
    schemaFields({
      type: () => z.literal("task"),
      suggested_project: () => Id.optional(),
      task_id: () => Id,
      title: () => z.string(),
    }),
  ),
  WorkOffer,
  ChannelPlan,
  HatPlan,
  /** Something the system says about the turn (interrupted, fallback engine, no answer): never the agent's words. */
  z.object(
    schemaFields({
      type: () => z.literal("notice"),
      level: () => z.enum(["info", "warn", "error"]),
      /** Stable code the UI translates (e.g. "run.interrupted"); `text` is the English fallback. */
      code: () => z.string(),
      text: () => z.string(),
      /** Values for the translated text's {placeholders}. */
      vars: () => z.record(z.string(), z.union([z.string(), z.number()])).optional(),
      /** Verbatim output that is never translated (e.g. a routine command's last lines). */
      detail: () => z.string().optional(),
    }),
  ),
]);
const KNOWN_PARTS: ReadonlySet<string> = new Set(KnownPart.options.map((o) => o.shape.type.value));

/**
 * A part this client does not know yet (sent by a newer core) is shown as a notice instead of breaking the whole
 * message: old apps and cached panels keep working while the protocol grows.
 */
export const Part = z.preprocess((v) => {
  const type = (v as { type?: unknown } | null)?.type;
  return typeof type === "string" && !KNOWN_PARTS.has(type)
    ? { type: "notice", level: "info", code: "part.unknown", text: `This part (${type}) needs a newer version of APX.` }
    : v;
}, KnownPart);
export type Part = z.infer<typeof KnownPart>;
