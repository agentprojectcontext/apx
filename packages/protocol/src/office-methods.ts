// Methods behind the office: tasks and commitments, routines and the attention tray (extensions: extension-methods.ts).
import { z } from "zod";
import { ErrandPlace } from "./car.ts";
import { deferMethod } from "./defer-method.ts";
import { Autonomy, Id, Message, ModelChoice, Nudge, Run, Thread } from "./domain.ts";
import {
  ActiveProfile,
  ApiClient,
  CallModel,
  ClientScope,
  Notification,
  ProfileInfo,
  Routine,
  RoutineAction,
  RoutineAutonomy,
  RoutineRun,
  Schedule,
  Task,
  TaskColumn,
  TaskEvent,
  TaskEvidence,
  TaskIcon,
  TaskKind,
  TaskPriority,
  TaskStage,
  TaskStageLink,
  TaskState,
  TaskTag,
  TaskWaiting,
  TaskWorkEntry,
} from "./office.ts";
import { schemaFields } from "./schema-fields.ts";

const TaskAttachment = z.object(
  schemaFields({
    media_id: () => Id,
    kind: () => z.enum(["image", "audio", "file"]),
    mime: () => z.string(),
    bytes: () => z.number().int(),
    name: () => z.string(),
  }),
);

export const officeMethods = {
  /** Snapshots selected readable media into the task; never shares its source chat. */
  "tasks.attach": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          media_ids: z.array(Id).min(1).max(20),
        })
        .strict(),
    result: () =>
      z.object({
        attachments: z.array(TaskAttachment),
      }),
    effect: true,
  }),
  "tasks.detach": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          media_id: Id,
        })
        .strict(),
    result: () =>
      z.object({
        removed: Id,
      }),
    effect: true,
    access: "human",
  }),
  /** Tasks (open by default) with the board's columns. An agent sees its own thread's project's and the global ones. */
  "tasks.list": deferMethod({
    params: () =>
      z
        .object({
          project: Id.optional(),
          state: TaskState.optional(),
          assignee: Id.optional(),
          /** Only commitments (tasks with a person), or one person's. */
          commitments: z.boolean().optional(),
          person: Id.optional(),
          limit: z.number().int().min(1).max(500).default(200),
          /** Stable ID order for traversing all matching tasks, rather than the recent-activity summary. */
          exhaustive: z.boolean().optional(),
          after: Id.optional(),
        })
        .strict(),
    result: () =>
      z.object({
        tasks: z.array(Task),
        columns: z.array(TaskColumn),
        next_cursor: Id.nullable().optional(),
        truncated: z.boolean().optional(),
      }),
    effect: false,
  }),
  "tasks.get": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
        })
        .strict(),
    /**
     * `sessions`: the chats its agents worked it in, oldest first (one per agent that took it). `consults`: the
     * teammates @mentioned on it, each asked apart (DECISIONS.md#d-073). `usage`: the tokens every turn on the task
     * took (its sessions, consults and conversation), by model. `subtasks`: the tasks under it, oldest activity first.
     */
    result: () =>
      z.object({
        task: Task,
        /** Its stages, in order. */
        stages: z.array(TaskStage).default([]),
        events: z.array(TaskEvent),
        attachments: z.array(TaskAttachment).default([]),
        /** Latest conversation messages, oldest first, including persisted evidence parts. */
        comments: z.array(Message).default([]),
        comments_truncated: z.boolean().default(false),
        sessions: z.array(Thread),
        primary_session: Thread.optional(),
        /** The owner's chat about it (`threads.create` with `about_task`), read only by them. */
        talk: Thread.optional(),
        /** What it waits on the owner for, oldest first; none when it does not. */
        waiting: z.array(TaskWaiting).default([]),
        /** Explicit updates passed on by the contact, never owner instructions or task comments. */
        contact_updates: z
          .array(
            z.object({
              at: z.string(),
              summary: z.string(),
              when: z.string().optional(),
              details: z.string().optional(),
            }),
          )
          .default([]),
        /**
         * The delivery: once closed, its closing turn; while in review, the hand-off that put it there. `verified`: the
         * closer's note when the message carries the delivery; `evidence`: what that message attached.
         */
        result: z
          .object({
            text: z.string(),
            at: z.string().optional(),
            verified: z.string().optional(),
            evidence: z.array(TaskEvidence).default([]),
            thread_id: Id.optional(),
            message_id: Id.optional(),
          })
          .optional(),
        consults: z.array(Thread).default([]),
        subtasks: z.array(Task).default([]),
        usage: z
          .array(
            z.object({
              model: z.string(),
              runs: z.number().int(),
              input: z.number().int(),
              output: z.number().int(),
            }),
          )
          .default([]),
      }),
    effect: false,
  }),
  "tasks.create": deferMethod({
    params: () =>
      z
        .object({
          title: z.string().trim().min(1).max(200),
          description: z.string().max(10000).optional(),
          goal: z.string().trim().max(500).optional(),
          /** An owner's chat message to keep verbatim; agents use their verified turn origin. */
          source_message: Id.optional(),
          attachments: z.array(Id).max(20).optional(),
          project: Id.optional(),
          assignee: Id.optional(),
          status: z.string().max(40).optional(),
          parent: Id.optional(),
          kind: TaskKind.optional(),
          /** An errand's place: the kinds of shop, a brand or one fixed place. */
          place: ErrandPlace.optional(),
          priority: TaskPriority.optional(),
          tags: z.array(TaskTag).max(12).optional(),
          due_at: z.string().max(40).optional(),
          remind_at: z.string().max(40).optional(),
          start_at: z.string().max(40).optional(),
          /** A task that follows something for days: when it ends, a month from now at most. */
          active_until: z.string().max(40).optional(),
          /** Its first stages, all still to do. */
          stages: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
          /** A proposal: it waits for the owner to accept it before anything starts. */
          propose: z.boolean().optional(),
          /** Work needs an assignee on acceptance; a capture is saved without dispatch. */
          proposal_intent: z.enum(["work", "capture"]).optional(),
          /** A commitment: the person (id or exact name) and who owes it (default: the owner). */
          person: z.string().max(80).optional(),
          owed_by: z.enum(["owner", "person"]).optional(),
        })
        .strict(),
    result: () => Task,
    effect: true,
  }),
  /**
   * Changes what is given; `null` clears assignee, dates and person. `project` moves the task (and its conversation);
   * `null` makes it global. An assignee from another project is unassigned.
   */
  "tasks.update": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          attachments: z.array(Id).max(20).optional(),
          title: z.string().trim().min(1).max(200).optional(),
          description: z.string().max(10000).optional(),
          status: z.string().max(40).optional(),
          assignee: Id.nullable().optional(),
          project: Id.nullable().optional(),
          /** Regroup existing work without starting it again; null detaches it. */
          parent: Id.nullable().optional(),
          kind: TaskKind.optional(),
          /** null clears it. */
          place: ErrandPlace.nullable().optional(),
          priority: TaskPriority.optional(),
          tags: z.array(TaskTag).max(12).optional(),
          due_at: z.string().max(40).nullable().optional(),
          remind_at: z.string().max(40).nullable().optional(),
          start_at: z.string().max(40).nullable().optional(),
          /** Now or earlier (the owner only): it ends now, with its summary. null: it no longer ends by date. */
          active_until: z.string().max(40).nullable().optional(),
          /** Who checks it in review: "owner" or an agent (id or name); null: the owner again. */
          reviewer: z.string().max(80).nullable().optional(),
          goal: z.string().trim().max(500).nullable().optional(),
          plan: z.string().max(4000).nullable().optional(),
          /** false accepts a proposal (the owner only): its work starts as if it had just been given. */
          proposed: z.literal(false).optional(),
          /** An agent putting someone on a task the owner did not ask to start: it waits for them as a proposal instead. */
          propose: z.literal(true).optional(),
          /** Explicit choice to save an old unassigned proposal that had no recorded intent. */
          save_proposal: z.literal(true).optional(),
          /** With `proposed: false`: the `updated_at` of the proposal the owner reviewed; required from the owner's apps. */
          proposal_updated_at: z.string().max(40).optional(),
          /** The owner only: the model its turns run on (null: its agents' own again). */
          model_choice: ModelChoice.nullable().optional(),
          /** The owner only: the mode its turns work in, capped by its project's (null: its agents' own again). */
          mode: Autonomy.nullable().optional(),
          awaits_owner: z.boolean().optional(),
          why: z.string().trim().max(1500).optional(),
          person: z.string().max(80).nullable().optional(),
          owed_by: z.enum(["owner", "person"]).optional(),
        })
        .strict(),
    result: () => Task,
    effect: true,
  }),
  /**
   * An agent working for the owner keeps a task's stages, its line on where it stands and its icon. A change with an
   * `id` (a stage's id, or its exact title) edits that stage; without one it adds it, at the end or `after` another
   * ("start": first). What is not named stays as it was.
   */
  "tasks.stages": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          summary: z.string().trim().max(300).nullable().optional(),
          icon: TaskIcon.nullable().optional(),
          /** An active task: when its agent looks again. */
          look_at: z.string().max(40).optional(),
          /** An active task: what changed that the owner would want to know; Home tells it, at most once a day. */
          news: z.string().trim().min(1).max(600).optional(),
          stages: z
            .array(
              z
                .object({
                  id: z.string().min(1).max(200).optional(),
                  title: z.string().trim().min(1).max(120).optional(),
                  state: z.enum(["pending", "doing", "done"]).optional(),
                  /** What happened or what is left, in a line; null clears it. */
                  note: z.string().trim().max(300).nullable().optional(),
                  /** Replaces what the stage had. */
                  evidence: z
                    .array(
                      z
                        .object({
                          kind: TaskStageLink.shape.kind,
                          ref: z.string().trim().min(1).max(2000),
                          label: z.string().trim().min(1).max(80),
                        })
                        .strict(),
                    )
                    .max(5)
                    .optional(),
                  after: z.string().max(200).optional(),
                  /** Takes it off the list; the task's history keeps it. */
                  remove: z.literal(true).optional(),
                })
                .strict(),
            )
            .max(40)
            .optional(),
        })
        .strict(),
    result: () => z.object({ task: Task, stages: z.array(TaskStage) }),
    effect: true,
  }),
  /** Done, dropped, or open again. */
  "tasks.close": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          state: TaskState,
          note: z.string().max(2000).optional(),
          rework: z.boolean().optional(),
        })
        .strict(),
    result: () => Task,
    effect: true,
  }),
  /**
   * How a commitment went: kept (done), missed or dropped (closed with that outcome), or renegotiated (still open,
   * with the new date agreed with the person).
   */
  "tasks.settle": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          outcome: z.enum(["kept", "missed", "dropped", "renegotiated"]),
          due_at: z.string().max(40).optional(),
          note: z.string().max(2000).optional(),
        })
        .strict(),
    result: () => Task,
    effect: true,
  }),
  /**
   * Stops a task (what runs in its chats, background commands too) and keeps it so, or puts someone on it: a stopped
   * one goes on, and one nobody is on (left for later, for a date, never begun) begins (DECISIONS.md#d-355). Only the
   * owner, or their agent when they asked for it in that turn.
   */
  "tasks.pause": deferMethod({
    params: () => z.object({ task: Id, paused: z.boolean() }).strict(),
    result: () => z.object({ task: Task, stopped: z.number().int() }),
    effect: true,
  }),
  /**
   * The owner goes on with a task themselves: a chat of theirs with the agent that worked it, which knows what was done
   * (DECISIONS.md#d-331). An open task stops, with all it did; a closed one stays closed. No model turn runs. Again with
   * nothing done on the task since: the same chat. Refusals carry `detail.reason`: `no_work` (nobody worked it) and
   * `outside` (someone other than the owner's), both bad_request; `busy` (stopped, but something is still finishing),
   * `agent_inactive` and `project_moving`, conflict.
   */
  "tasks.to_chat": deferMethod({
    params: () => z.object({ task: Id }).strict(),
    result: () => Thread,
    effect: true,
    access: "human",
  }),
  /**
   * The owner wrote about this task from another chat: hands their words to who works it, as they wrote them. When it
   * waits for them they are the answer; when it waits for nothing, something it must hear. Only the agent they wrote to, in that turn. `passed`: what it handed over;
   * without it nothing was, and `waiting` says what only the owner can answer. `files`: what the message carried, which
   * the task does not have yet. `kept`: the words stay on the task only,
   * since it began to wait after they wrote (`late`) or is not to go on now (`held`).
   */
  "tasks.answer": deferMethod({
    params: () => z.object({ task: Id }).strict(),
    result: () =>
      z.object({
        task: Task,
        passed: z.string().optional(),
        files: z.array(Id).optional(),
        kept: z.enum(["late", "held"]).optional(),
        waiting: z.array(TaskWaiting),
      }),
    effect: true,
  }),
  /**
   * Stops a task and deletes it. For 30 days `tasks.restore` brings it back; then its history and its conversation go
   * for good. Subtasks stay.
   */
  "tasks.delete": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
        })
        .strict(),
    result: () =>
      z.object({
        deleted: Id,
      }),
    effect: true,
    access: "human",
  }),
  /** The tasks `tasks.restore` can still bring back, last deleted first. */
  "tasks.deleted": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        tasks: z.array(z.object({ id: Id, title: z.string(), project_id: Id.optional(), deleted_at: z.string() })),
      }),
    effect: false,
    access: "human",
  }),
  /** Brings back a task deleted in the last 30 days, stopped if it was open. */
  "tasks.restore": deferMethod({
    params: () => z.object({ task: Id }).strict(),
    result: () => Task,
    effect: true,
    access: "human",
  }),
  /**
   * What was done on a task, newest first, to look at and not to answer: what its agents ran and said in its chats, and
   * the stages that moved. `before` is the `next` of the page above; without `next` there is nothing older.
   */
  "tasks.work": deferMethod({
    params: () => z.object({ task: Id, before: z.string().max(40).optional() }).strict(),
    result: () => z.object({ entries: z.array(TaskWorkEntry), next: z.string().optional() }),
    effect: false,
    access: "human",
  }),
  /** @deprecated Task history is read-only. Send to the main session returned by tasks.get; this method rejects writes. */
  "tasks.comment": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          text: z.string().trim().min(1).max(20000),
          attachments: z.array(Id).min(1).max(5).optional(),
        })
        .strict(),
    result: () =>
      z.object({
        message: Message,
        runs: z.array(Run),
      }),
    effect: true,
  }),
  /** @deprecated Task history is preserved read-only; this method rejects removal or replacement. */
  "tasks.tidy": deferMethod({
    params: () =>
      z
        .object({
          task: Id,
          remove: z.array(Id).min(1).max(500),
          summary: z.string().trim().min(1).max(3000).optional(),
        })
        .strict(),
    result: () =>
      z.object({
        removed: z.number().int(),
        kept: z.array(Id),
        message: Message.optional(),
      }),
    effect: true,
  }),
  /** Routines, all or one project's (the global ones have no project). */
  "routines.list": deferMethod({
    params: () =>
      z
        .object({
          project: Id.optional(),
        })
        .strict(),
    result: () =>
      z.object({
        routines: z.array(Routine),
      }),
    effect: false,
    access: "human",
  }),
  /** Creates (no id) or changes a routine; the next run is computed from its schedule. */
  "routines.set": deferMethod({
    params: () =>
      z
        .object({
          id: Id.optional(),
          name: z.string().trim().min(1).max(120),
          agent: Id,
          project: Id.optional(),
          schedule: Schedule,
          /** Absent: what the routine had ("agent" for a new one). A shell routine's prompt is a short note. */
          action: RoutineAction.optional(),
          prompt: z.string().trim().min(1).max(20000),
          /** On a change, absent keeps what the routine had and "" removes it. */
          pre_command: z.string().trim().max(4000).optional(),
          post_command: z.string().trim().max(4000).optional(),
          /** Absent: what the routine had ("always" for a new one). */
          call_model: CallModel.optional(),
          /** Absent: what the routine had (off for a new one). */
          anchor: z.boolean().optional(),
          /** Model calls each run may make. Absent keeps what the routine had; null goes back to the default. */
          max_steps: z.number().int().min(5).max(200).nullable().optional(),
          /** How its runs act. Absent keeps what the routine had; null goes back to the agent's own mode. */
          autonomy: RoutineAutonomy.nullable().optional(),
          enabled: z.boolean().default(true),
        })
        .strict(),
    result: () => Routine,
    effect: true,
    access: "human",
  }),
  /** Changes a secretary capability without replacing its scheduled record, cursor or history. */
  "secretary.set": deferMethod({
    params: () =>
      z
        .object({
          action: z.enum(["relay"]),
          id: Id.optional(),
          enabled: z.boolean(),
          prompt: z.string().trim().min(1).max(20000).optional(),
        })
        .strict(),
    result: () => Routine,
    effect: true,
    access: "human",
  }),
  "profiles.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        profiles: z.array(ProfileInfo),
        active: ActiveProfile,
        routines: z.array(Routine),
        changed: z.array(Id).default([]),
      }),
    effect: false,
    access: "human",
  }),
  /**
   * Runs a profile (or none) with these values: its routines are created or adopted, rescheduled and turned on; the
   * previous profile's are turned off. Prompts the owner edited stay.
   */
  "profiles.set": deferMethod({
    params: () =>
      z
        .object({
          id: z.string().nullable(),
          values: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
        })
        .strict(),
    result: () =>
      z.object({
        active: ActiveProfile,
        routines: z.array(Routine),
        changed: z.array(Id).default([]),
      }),
    effect: true,
    access: "human",
  }),
  /** Puts back a profile routine's default prompt. */
  "profiles.restore": deferMethod({
    params: () =>
      z
        .object({
          routine: Id,
        })
        .strict(),
    result: () => Routine,
    effect: true,
    access: "human",
  }),
  /** Installs a profile from a folder with an apx-profile.json (copied into APX's home; one of the same id is replaced). */
  "profiles.install": deferMethod({
    params: () =>
      z
        .object({
          path: z.string().min(1).max(1000),
        })
        .strict(),
    result: () =>
      z.object({
        profile: ProfileInfo,
      }),
    effect: true,
    access: "human",
  }),
  /** Removes an installed profile (APX's own stay); if it was running, the super-agent goes back to none. */
  "profiles.remove": deferMethod({
    params: () =>
      z
        .object({
          id: z.string(),
        })
        .strict(),
    result: () =>
      z.object({
        removed: z.boolean(),
      }),
    effect: true,
    access: "human",
  }),
  /**
   * An agent tells the owner something now, from work they are not watching (a routine, a task, a long job). It goes
   * through the interruption budget like a routine's news, and lands in the tray either way.
   */
  "notices.notify": deferMethod({
    params: () =>
      z
        .object({
          text: z.string().min(1).max(1000),
          critical: z.boolean().optional(),
        })
        .strict(),
    result: () =>
      z.object({
        state: Nudge.shape.state,
      }),
    effect: true,
  }),
  "routines.remove": deferMethod({
    params: () =>
      z
        .object({
          routine: Id,
        })
        .strict(),
    result: () =>
      z.object({
        removed: z.boolean(),
      }),
    effect: true,
    access: "human",
  }),
  /** Runs a routine now, outside its schedule. */
  "routines.run": deferMethod({
    params: () =>
      z
        .object({
          routine: Id,
        })
        .strict(),
    result: () => RoutineRun,
    effect: true,
    access: "human",
  }),
  "routines.runs": deferMethod({
    params: () =>
      z
        .object({
          routine: Id,
          limit: z.number().int().min(1).max(200).default(20),
        })
        .strict(),
    result: () =>
      z.object({
        runs: z.array(RoutineRun),
      }),
    effect: false,
    access: "human",
  }),
  /** The attention tray, newest first, with how many are unread. */
  "notifications.list": deferMethod({
    params: () =>
      z
        .object({
          unread_only: z.boolean().default(false),
          limit: z.number().int().min(1).max(200).default(50),
        })
        .strict(),
    result: () =>
      z.object({
        notifications: z.array(Notification),
        unread: z.number().int(),
      }),
    effect: false,
    access: "human",
  }),
  /** Marks notices read: the given ones, or every one. */
  "notifications.read": deferMethod({
    params: () =>
      z
        .object({
          ids: z.array(Id).max(200).optional(),
        })
        .strict(),
    result: () =>
      z.object({
        unread: z.number().int(),
      }),
    effect: true,
    access: "human",
  }),
  "clients.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        clients: z.array(ApiClient),
      }),
    effect: false,
    access: "human",
  }),
  /** A token for an outside app; it is shown once and only its fingerprint is kept. */
  "clients.create": deferMethod({
    params: () =>
      z
        .object({
          name: z.string().trim().min(1).max(60),
          scopes: z.array(ClientScope).min(1).max(2),
        })
        .strict(),
    result: () =>
      z.object({
        client: ApiClient,
        token: z.string(),
      }),
    effect: true,
    access: "human",
    replay: false,
  }),
  "clients.revoke": deferMethod({
    params: () =>
      z
        .object({
          id: Id,
        })
        .strict(),
    result: () =>
      z.object({
        revoked: z.boolean(),
      }),
    effect: true,
    access: "human",
  }),
} as const;
