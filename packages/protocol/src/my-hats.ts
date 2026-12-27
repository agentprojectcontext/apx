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
          name: z.string().trim().min(1).max(60),
          /** What it is for, in a line. */
          description: z.string().trim().max(200).default(""),
          /** How to work with it on. */
          instructions: z.string().trim().min(1).max(HAT_WORDS_MAX),
          skills: z.array(z.string().min(1).max(120)).max(50).default([]),
          model: z.string().min(1).max(200).nullish(),
          shape: Shape.optional(),
        })
        .strict(),
    result: () => z.object({ hat: OwnerHat }).strict(),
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
