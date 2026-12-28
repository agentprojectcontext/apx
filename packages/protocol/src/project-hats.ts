import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { HatLook } from "./domain-models.ts";
import { Autonomy } from "./domain-projects.ts";

const Named = z.object({ id: z.string(), name: z.string() }).strict();

/** A way of working a project keeps from one of its agents, under that agent's id (DECISIONS.md#d-322). */
export const Hat = z
  .object({
    id: z.string(),
    /** What it is for; `was`, the name its agent had, when it is another one. */
    name: z.string(),
    was: z.string().optional(),
    slug: z.string(),
    role: z.string(),
    /** What it is for, in a sentence. */
    description: z.string().optional(),
    blob: z.string().optional(),
    look: HatLook.optional(),
    skills: z.array(z.string()).optional(),
    prefer_skills: z.boolean().optional(),
    /** Its preferred model, and whether it is one the owner's settings use (any other is left out). */
    model: z.string().optional(),
    model_used: z.boolean().optional(),
  })
  .strict();
export type Hat = z.infer<typeof Hat>;

/** Why a project cannot switch now. Clients say each in their own words. */
export const HatsBlocker = z.enum(["no_agents", "folder_missing", "active_work", "kept_work", "agent_move"]);
export type HatsBlocker = z.infer<typeof HatsBlocker>;

/** What a stricter agent was held to: `reads` changed nothing, `asks` asked the owner for more. */
export const HatsLimit = z.enum(["reads", "asks", "tools", "rules"]);
export type HatsLimit = z.infer<typeof HatsLimit>;

/** What a project's switch to one agent with hats changes: counts and names, never message or note text. */
export const HatsPreview = z
  .object({
    id: z.uuid(),
    project: z.string(),
    project_name: z.string(),
    /** The one agent that works there from then on, as the owner picked it or as APX proposes, and who it could be. */
    agent: Named.optional(),
    agents: z.array(Named),
    hats: z.array(Hat),
    /** What held an agent back and holds nobody as a hat: the agent works with its own permissions. */
    limits: z.array(z.object({ hat: z.string(), lost: z.array(HatsLimit) }).strict()),
    /** Notes of the hats that become the project's, and the ones that stay apart (a global agent's). */
    notes: z.number().int().nonnegative(),
    notes_apart: z.number().int().nonnegative(),
    tasks: z.number().int().nonnegative(),
    chats: z.number().int().nonnegative(),
    /** Chats with the agents that become hats: kept to read. */
    chats_read_only: z.number().int().nonnegative(),
    /** `asks_more`: the agent asks more than the routine's did. `keeps`: the stricter mode it goes on with. */
    routines: z.array(Named.extend({ hat: z.string(), asks_more: z.boolean(), keeps: Autonomy.optional() })),
    /** Hats whose agent goes on answering other people, as itself. */
    answers: z.array(Named),
    blockers: z.array(z.object({ code: HatsBlocker, names: z.array(z.string()) }).strict()),
    revision: z.string().min(1),
  })
  .strict();
export type HatsPreview = z.infer<typeof HatsPreview>;

export const HatsReceipt = z
  .object({
    id: z.uuid(),
    project: z.string(),
    state: z.enum(["on", "restored"]),
    at: z.string(),
    hats: z.number().int().nonnegative(),
    notes: z.number().int().nonnegative(),
    tasks: z.number().int().nonnegative(),
    chats: z.number().int().nonnegative(),
    /** The last moment it can be undone. */
    until: z.string().optional(),
    /** Restored: what changed after the switch and so was left as it is now. */
    kept: z.number().int().nonnegative().optional(),
  })
  .strict();
export type HatsReceipt = z.infer<typeof HatsReceipt>;

/** All the owner's projects switched to one agent each, one at a time, after a copy of their data. */
export const HatsSwitch = z
  .object({
    id: z.uuid(),
    /** `stopped`: the copy could not be made, so nothing changed. */
    state: z.enum(["copying", "going", "done", "stopped"]),
    at: z.string(),
    /** The copy's file, listed with the owner's other copies in Storage. */
    backup: z.string(),
    /** The owner read how it ended. */
    seen: z.boolean().optional(),
    /** Why there was no copy. */
    error: z.enum(["no_room", "copy_failed"]).optional(),
    projects: z.array(
      z
        .object({
          project: z.string(),
          agent: z.string(),
          /** Its own switch's id, so one interrupted is never done twice. */
          id: z.uuid(),
          /** `skipped`: it had switched already or is no longer there. `failed`: it stays as it was. */
          state: z.enum(["waiting", "done", "skipped", "failed"]),
          /** Its routines that ask for the owner's OK from now on, and the agents that go on answering people. */
          asks_more: z.array(z.string()).optional(),
          answers: z.array(z.string()).optional(),
          /** What a waiting one waits for. */
          waits: z.array(z.object({ code: HatsBlocker, names: z.array(z.string()) }).strict()).optional(),
        })
        .strict(),
    ),
  })
  .strict();
export type HatsSwitch = z.infer<typeof HatsSwitch>;

export const projectHatsMethods = {
  /** Every project that would switch, with who stays in each, and how a switch already started is going. */
  "projects.hats_all": deferMethod({
    params: () => z.object({}).strict(),
    result: () => z.object({ projects: z.array(HatsPreview), switch: HatsSwitch.optional() }).strict(),
    effect: false,
    access: "human",
  }),
  /**
   * What the owner has to be shown: `due`, the projects waiting for their yes (none while a switch is going on), and
   * how the last one went. Read on every `team.updated`, so it plans nothing.
   */
  "projects.hats_switch": deferMethod({
    params: () => z.object({}).strict(),
    result: () => z.object({ due: z.array(z.string()), switch: HatsSwitch.optional() }).strict(),
    effect: false,
    access: "human",
  }),
  /** The owner read how the switch ended: no device shows it again. */
  "projects.hats_seen": deferMethod({
    params: () => z.object({ id: z.uuid() }).strict(),
    result: () => z.object({}).strict(),
    effect: true,
    access: "human",
  }),
  /**
   * Starts it: `projects` says who stays in each (the ones left out stay as they are). It goes on by itself, also after
   * a restart; a project with work under way waits its turn. The same id again answers how it is going.
   */
  "projects.hats_start": deferMethod({
    params: () =>
      z
        .object({
          id: z.uuid(),
          projects: z.array(z.object({ project: z.string().min(1), agent: z.string().min(1) }).strict()).min(1),
        })
        .strict(),
    result: () => HatsSwitch,
    effect: true,
    access: "human",
  }),
  /** Whether a project works with one agent, which, and the hats it has. */
  "projects.hats": deferMethod({
    params: () => z.object({ project: z.string().min(1) }).strict(),
    result: () =>
      z
        .object({
          on: z.boolean(),
          agent: Named.optional(),
          hats: z.array(Hat),
          /** The owner's own hats it uses, and whether that is all of them. */
          mine: z.array(Hat),
          uses: z.enum(["all", "chosen"]),
          move: HatsReceipt.optional(),
          /** Who has something left out of their instructions: what spoke of the team they had. */
          trimmed: z.array(z.string()),
        })
        .strict(),
    effect: false,
    access: "human",
  }),
  /** The instructions of a hat or of a project's one agent, as written, with the parts it no longer works with marked. */
  "projects.hat_words": deferMethod({
    params: () => z.object({ agent: z.string().min(1) }).strict(),
    result: () =>
      z
        .object({
          parts: z.array(z.object({ text: z.string(), cut: z.literal(true).optional() }).strict()),
          /** The owner chose to work with all of it. */
          original: z.boolean(),
        })
        .strict(),
    effect: false,
    access: "human",
  }),
  /** Works with the instructions as written (`original`), or without the marked parts again. */
  "projects.hat_words_set": deferMethod({
    params: () => z.object({ agent: z.string().min(1), original: z.boolean() }).strict(),
    result: () => z.object({}).strict(),
    effect: true,
    access: "human",
  }),
  /** What the switch would change now, without changing it. `agent`: who stays; absent, the one APX proposes. */
  "projects.hats_preview": deferMethod({
    params: () => z.object({ project: z.string().min(1), agent: z.string().min(1).optional() }).strict(),
    result: () => HatsPreview,
    effect: false,
    access: "human",
  }),
  /** Switches the project as previewed: refused when anything changed since. The same id again answers the same. */
  "projects.hats_apply": deferMethod({
    params: () =>
      z
        .object({ project: z.string().min(1), agent: z.string().min(1), id: z.uuid(), revision: z.string().min(1) })
        .strict(),
    result: () => HatsReceipt,
    effect: true,
    access: "human",
  }),
  /** Brings the project's agents back with what was theirs; what changed since stays as it is. */
  "projects.hats_restore": deferMethod({
    params: () => z.object({ project: z.string().min(1) }).strict(),
    result: () => HatsReceipt,
    effect: true,
    access: "human",
  }),
  /** Puts a hat on in a chat, or takes it off (`hat: null`), from its next turn. */
  "threads.hat": deferMethod({
    params: () => z.object({ thread: z.string().min(1), hat: z.string().min(1).nullable() }).strict(),
    result: () => z.object({ hat: Named.optional() }).strict(),
    effect: true,
    access: "human",
  }),
} as const;
