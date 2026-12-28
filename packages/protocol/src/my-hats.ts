import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { HAT_SHAPES } from "./domain-models.ts";
import { HatPlan } from "./domain-parts.ts";
import { Hat } from "./project-hats.ts";

const Named = z.object({ id: z.string(), name: z.string() }).strict();
const Shape = z.enum(HAT_SHAPES);

/** One of the owner's own hats, or one a project keeps from an agent it had, with where it may be put on. */
export const OwnerHat = Hat.extend({
  /** The project it is of; the owner's own have none. */
  project: Named.optional(),
  used_in: z.array(Named),
  /** The owner turned it off: it is kept, and no chat offers it. */
  off: z.literal(true).optional(),
  /** What works with it now. */
  now: z
    .object({
      chats: z.number().int().nonnegative(),
      tasks: z.number().int().nonnegative(),
      routines: z.number().int().nonnegative(),
    })
    .strict(),
}).strict();
export type OwnerHat = z.infer<typeof OwnerHat>;

/** A project whose agent puts hats on, and whether it uses all of the owner's or only some. */
export const HatPlace = Named.extend({
  uses: z.enum(["all", "chosen"]),
  /** It has a single agent that never had a hat: choosing its hats is what starts it. */
  fresh: z.literal(true).optional(),
}).strict();
export type HatPlace = z.infer<typeof HatPlace>;

export const HAT_WORDS_MAX = 30_000;
export const HATS_AT_ONCE = 100;

/** What each group of ready hats is for. */
export const HAT_GROUPS = ["build", "design", "sell", "write", "run", "learn", "home"] as const;
export type HatGroup = (typeof HAT_GROUPS)[number];

/** A hat ready to add, as APX brings it. */
export const ReadyHat = z
  .object({
    id: z.string(),
    group: z.enum(HAT_GROUPS),
    name: z.string(),
    description: z.string(),
    instructions: z.string(),
    shape: Shape,
  })
  .strict();
export type ReadyHat = z.infer<typeof ReadyHat>;

const Written = {
  name: z.string().trim().min(1).max(60),
  /** What it is for, in a line. */
  description: z.string().trim().max(200).default(""),
  /** How to work with it on. */
  instructions: z.string().trim().min(1).max(HAT_WORDS_MAX),
  skills: z.array(z.string().min(1).max(120)).max(50).default([]),
  prefer_skills: z.boolean().optional(),
  model: z.string().min(1).max(200).nullish(),
  shape: Shape.optional(),
};

export const myHatsMethods = {
  /** Every hat there is, the owner's first, and the projects one may be used in. */
  "hats.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () => z.object({ hats: z.array(OwnerHat), projects: z.array(HatPlace) }).strict(),
    effect: false,
    access: "human",
  }),
  /** Writes one of the owner's own hats; without `hat`, a new one. */
  "hats.save": deferMethod({
    params: () =>
      z
        .object({
          hat: z.string().min(1).optional(),
          ...Written,
        })
        .strict(),
    result: () => z.object({ hat: OwnerHat }).strict(),
    effect: true,
    access: "human",
  }),
  /** The hats APX brings ready to add, in English. */
  "hats.ready": deferMethod({
    params: () => z.object({}).strict(),
    result: () => z.object({ hats: z.array(ReadyHat) }).strict(),
    effect: false,
    access: "human",
  }),
  /** Adds several hats of the owner's own at once: ready ones, or read from files. All of them or none. */
  "hats.add": deferMethod({
    params: () => z.object({ hats: z.array(z.object(Written).strict()).min(1).max(HATS_AT_ONCE) }).strict(),
    result: () => z.object({ hats: z.array(z.string()) }).strict(),
    effect: true,
    access: "human",
  }),
  /** Turns any hat off or on again, a project's too: off, it is kept and no chat offers it. */
  "hats.off": deferMethod({
    params: () => z.object({ hats: z.array(z.string().min(1)).min(1).max(500), off: z.boolean() }).strict(),
    result: () => z.object({}).strict(),
    effect: true,
    access: "human",
  }),
  /** Saves the hat an agent proposed in a chat (`HatPlan`), as the owner read it, and lets its project use it. */
  "hats.accept": deferMethod({
    params: () => z.object({ message: z.string().min(1), plan: z.string().min(1) }).strict(),
    result: () => z.object({ part: HatPlan }).strict(),
    effect: true,
    access: "human",
  }),
  /** The drawing of any hat, a project's too. */
  "hats.look": deferMethod({
    params: () => z.object({ hat: z.string().min(1), shape: Shape }).strict(),
    result: () => z.object({}).strict(),
    effect: true,
    access: "human",
  }),
  /** Deletes one of the owner's own: chats and tasks go on without it, and its routines as their project's agent. */
  "hats.delete": deferMethod({
    params: () => z.object({ hat: z.string().min(1) }).strict(),
    result: () => z.object({}).strict(),
    effect: true,
    access: "human",
  }),
  /** Drafts how to work with a hat on out of what the owner wants it for. Saves nothing; empty with no model to ask. */
  "hats.draft": deferMethod({
    params: () => z.object({ name: z.string().trim().max(60), about: z.string().trim().min(1).max(2_000) }).strict(),
    result: () => z.object({ instructions: z.string() }).strict(),
    effect: false,
    access: "human",
  }),
  /** Which of the owner's own hats a project uses: all of them, the ones written later too, or these. */
  "projects.hats_pick": deferMethod({
    params: () =>
      z
        .object({ project: z.string().min(1), hats: z.union([z.literal("all"), z.array(z.string().min(1)).max(500)]) })
        .strict(),
    result: () => z.object({}).strict(),
    effect: true,
    access: "human",
  }),
} as const;
