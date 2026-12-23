// What an agent may do on its own for people who are not the owner: tools of connected services the owner allowed one by
// one, kept in APX and never in the project's agent file. See DECISIONS.md#d-331
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { Id } from "./domain.ts";

/**
 * How the service knows who is writing. Always filled in by the core from the chat itself, or from the customer number
 * the owner wrote on the contact's card; the agent never sees nor chooses it.
 */
export const ContactIdentity = z.enum(["phone", "phone_digits", "email", "address", "code"]);
export type ContactIdentity = z.infer<typeof ContactIdentity>;

/** Whose data a tool shows or changes: anyone's (a catalog, opening hours), or only that of who is writing. */
export const AttentionData = z.enum(["public", "own"]);
export type AttentionData = z.infer<typeof AttentionData>;
export const AttentionMode = z.enum(["alone", "ask"]);
export type AttentionMode = z.infer<typeof AttentionMode>;

const ParamName = z.string().min(1).max(200);
/** What the owner decided about one tool. */
export const AttentionChoice = z
  .object({
    data: AttentionData,
    /** Parameters the core fills in with who the contact is. */
    bind: z
      .array(z.object({ param: ParamName, from: ContactIdentity }).strict())
      .max(10)
      .default([]),
    /** Parameters with a value the owner fixed. */
    fixed: z.record(ParamName, z.union([z.string().max(2000), z.number(), z.boolean()])).default({}),
    /** The only parameters the agent fills in; one left out of the three is never sent. */
    open: z.array(ParamName).max(60).default([]),
    mode: AttentionMode,
    /** Calls each contact gets in 24 hours. */
    per_day: z.number().int().min(1).max(200),
  })
  .strict();
export type AttentionChoice = z.infer<typeof AttentionChoice>;

/** Why a tool always asks, or cannot be allowed at all. */
export const AttentionLock = z.enum(["cannot_undo", "money_or_others"]);
export type AttentionLock = z.infer<typeof AttentionLock>;
/** `whose_unknown`: it shows someone's things and has no input that says whose. */
export const AttentionBlock = z.enum(["unclear_inputs", "whose_unknown"]);
export type AttentionBlock = z.infer<typeof AttentionBlock>;

const Param = z.object({
  name: z.string(),
  description: z.string().optional(),
  type: z.string().optional(),
  required: z.boolean(),
  /** It says whose data is asked for: filled in by the core or never sent, not the agent's to choose. */
  personal: z.boolean(),
});

export const AttentionTool = z.object({
  id: z.string(),
  service: z.string(),
  service_id: z.string(),
  tool: z.string(),
  title: z.string(),
  description: z.string().optional(),
  /** It only reads. */
  reads: z.boolean(),
  choice: AttentionChoice,
  /**
   * The accounts this agent answers other people on: `alone` or `asks` there, or `unknown` when that account does not say
   * who is writing the way this tool needs it, so it is not used there.
   */
  accounts: z.array(z.object({ id: z.string(), label: z.string(), how: z.enum(["alone", "asks", "unknown"]) })),
  /** It works only with people whose card has the number the service knows them by. */
  needs_code: z.boolean(),
  /** `changed`: the service changed it after the owner allowed it, so it is off until they look again. */
  state: z.enum(["ready", "changed", "off"]),
});
export type AttentionTool = z.infer<typeof AttentionTool>;

export const AttentionOffer = z.object({
  tool: z.string(),
  title: z.string(),
  description: z.string().optional(),
  reads: z.boolean(),
  params: z.array(Param),
  /** Where the owner starts from; absent when it cannot be allowed. */
  suggested: AttentionChoice.optional(),
  /** Inputs `suggested` leaves out because they could name someone or their things: the owner opens each, or nobody. */
  doubts: z.array(z.string()).default([]),
  /** It asks every time, whatever the owner would choose. */
  always_asks: AttentionLock.optional(),
  blocked: AttentionBlock.optional(),
  /** The grant it already has with this agent. */
  allowed: z.string().optional(),
});
export type AttentionOffer = z.infer<typeof AttentionOffer>;

export const AttentionEntry = z.object({
  id: z.string(),
  at: z.string(),
  agent_id: Id,
  person_id: Id.optional(),
  thread_id: Id,
  title: z.string(),
  /** What the agent filled in, as short text. */
  detail: z.string().optional(),
  reads: z.boolean(),
  state: z.enum(["done", "failed", "running", "waiting", "declined"]),
});
export type AttentionEntry = z.infer<typeof AttentionEntry>;

const ContactCodeInfo = z.object({
  code: z.string(),
  services: z.array(z.string()),
  /** Accounts where they have an address linked after the code was written: it does not count there until set again. */
  left_out: z.array(z.string()),
});

export const attentionMethods = {
  "attention.tools": deferMethod({
    params: () => z.object({ agent: Id }).strict(),
    result: () => z.object({ tools: z.array(AttentionTool) }),
    effect: false,
    access: "human",
  }),
  /** The connected services this agent could be given tools of, without starting any. */
  "attention.services": deferMethod({
    params: () => z.object({ agent: Id }).strict(),
    result: () => z.object({ services: z.array(z.object({ id: z.string(), name: z.string() })) }),
    effect: false,
    access: "human",
  }),
  /** One service's tools, each with where the owner would start from. Starts the service. */
  "attention.offers": deferMethod({
    params: () => z.object({ agent: Id, service: z.string().min(1) }).strict(),
    result: () => z.object({ tools: z.array(AttentionOffer), error: z.string().optional() }),
    effect: true,
    access: "human",
  }),
  /** Allows one tool, or changes how it is allowed. */
  "attention.allow": deferMethod({
    params: () =>
      z.object({ agent: Id, service: z.string().min(1), tool: z.string().min(1), choice: AttentionChoice }).strict(),
    result: () => z.object({ tool: AttentionTool }),
    effect: true,
    access: "human",
  }),
  "attention.remove": deferMethod({
    params: () => z.object({ agent: Id, id: z.string().min(1) }).strict(),
    result: () => z.object({ removed: z.boolean() }),
    effect: true,
    access: "human",
  }),
  /** What was done for a contact with these tools, and what waits for the owner's yes, the newest first. */
  "attention.log": deferMethod({
    params: () => z.object({ person: Id, limit: z.number().int().min(1).max(100).default(20) }).strict(),
    result: () => z.object({ entries: z.array(AttentionEntry) }),
    effect: false,
    access: "human",
  }),
  /** The number or code a service knows this contact by, written by the owner, and the services that ask for it. */
  "contacts.code": deferMethod({
    params: () => z.object({ person: Id }).strict(),
    result: () => ContactCodeInfo,
    effect: false,
    access: "human",
  }),
  "contacts.code.set": deferMethod({
    params: () => z.object({ person: Id, code: z.string().trim().max(120) }).strict(),
    result: () => ContactCodeInfo,
    effect: true,
    access: "human",
  }),
} as const;
