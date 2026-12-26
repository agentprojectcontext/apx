// Tools the owner makes for their agents out of a Flow or a file of a project, to be allowed for other people like a
// connected service's. See DECISIONS.md#d-336
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { Id } from "./domain.ts";

/** What it does at most: only looks, changes something that can be put back, or something that cannot. */
export const OwnToolEffect = z.enum(["reads", "undoable", "for_good"]);
export type OwnToolEffect = z.infer<typeof OwnToolEffect>;

export const OwnToolInput = z
  .object({
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,59}$/),
    about: z.string().max(300).default(""),
    required: z.boolean().default(true),
  })
  .strict();

const From = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("flow"), flow: z.string().min(1).max(128) }).strict(),
  /** `file` is inside the project's folder. */
  z.object({ kind: z.literal("file"), project: Id, file: z.string().min(1).max(500) }).strict(),
]);

export const OwnToolDraft = z
  .object({
    name: z.string().trim().min(1).max(80),
    /** What it is for, as the agent reads it. */
    about: z.string().trim().max(600).default(""),
    from: From,
    inputs: z
      .array(OwnToolInput)
      .max(20)
      .default([])
      .refine((l) => new Set(l.map((i) => i.name)).size === l.length, "an input is there twice"),
    /** What the owner says it does. A Flow whose steps say more is held to them. */
    effect: OwnToolEffect,
  })
  .strict();
export type OwnToolDraft = z.infer<typeof OwnToolDraft>;
export const OwnTool = OwnToolDraft.extend({ slug: z.string() });
export type OwnTool = z.infer<typeof OwnTool>;

export const ownToolMethods = {
  "own_tools.list": deferMethod({
    /** Without an agent: those of every project, for an account. */
    params: () => z.object({ agent: Id.optional() }).strict(),
    result: () =>
      z.object({
        tools: z.array(OwnTool.extend({ missing: z.boolean() })),
        /** The Flows one can be made from, with what each is asked and does. */
        flows: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            project: Id,
            inputs: z.array(z.string()),
            effect: OwnToolEffect,
            /** The owner may say it does less: APX cannot tell what a command or a call does. */
            effect_open: z.boolean(),
          }),
        ),
      }),
    effect: false,
    access: "human",
  }),
  /** The file one is made of, for the owner to read before allowing it. */
  "own_tools.source": deferMethod({
    params: () => z.object({ slug: z.string().min(1) }).strict(),
    result: () => z.object({ text: z.string() }),
    effect: false,
    access: "human",
  }),
  "own_tools.set": deferMethod({
    params: () => z.object({ agent: Id.optional(), slug: z.string().optional(), tool: OwnToolDraft }).strict(),
    result: () => z.object({ tool: OwnTool }),
    effect: true,
    access: "human",
  }),
  "own_tools.remove": deferMethod({
    params: () => z.object({ slug: z.string().min(1) }).strict(),
    result: () => z.object({ removed: z.boolean() }),
    effect: true,
    access: "human",
  }),
} as const;
