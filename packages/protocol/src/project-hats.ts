import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { HatLook } from "./domain-models.ts";
import { Autonomy } from "./domain-projects.ts";

const Named = z.object({ id: z.string(), name: z.string() }).strict();

/** A way of working a project keeps from one of its agents, under that agent's id (DECISIONS.md#d-322). */
export const Hat = z
  .object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    role: z.string(),
    blob: z.string().optional(),
    look: HatLook.optional(),
    skills: z.array(z.string()).optional(),
    /** Its preferred model, and whether it is one the owner's settings use (any other is left out). */
    model: z.string().optional(),
    model_used: z.boolean().optional(),
  })
  .strict();
export type Hat = z.infer<typeof Hat>;

/** Why a project cannot switch now. Clients say each in their own words. */
export const HatsBlocker = z.enum([
  "no_agents",
  "folder_missing",
  "active_work",
  "kept_work",
  "agent_move",
  "answers_channel",
  "flow_binding",
]);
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
    /** Chats between agents and groups: kept to read, nobody answers there. */
    chats_read_only: z.number().int().nonnegative(),
    /** `asks_more`: the agent asks more than the routine's did. `keeps`: the stricter mode it goes on with. */
    routines: z.array(Named.extend({ hat: z.string(), asks_more: z.boolean(), keeps: Autonomy.optional() })),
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
    /** Restored: what changed after the switch and so was left as it is now. */
    kept: z.number().int().nonnegative().optional(),
  })
  .strict();
export type HatsReceipt = z.infer<typeof HatsReceipt>;

export const projectHatsMethods = {
  /** Whether a project works with one agent, which, and the hats it has. */
  "projects.hats": deferMethod({
    params: () => z.object({ project: z.string().min(1) }).strict(),
    result: () =>
      z.object({ on: z.boolean(), agent: Named.optional(), hats: z.array(Hat), move: HatsReceipt.optional() }).strict(),
    effect: false,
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
