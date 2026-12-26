// What an agent may do on its own for people who are not the owner: tools of connected services the owner allowed one by
// one, kept in APX and never in the project's agent file. See DECISIONS.md#d-336
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { Id } from "./domain.ts";

/**
 * How the service knows who is writing. Always filled in by the core from the chat itself, or from the customer number
 * the owner wrote on the contact's card; the agent never sees nor chooses it.
 */
export const ContactIdentity = z.enum(["phone", "phone_digits", "email", "address", "code"]);
export type ContactIdentity = z.infer<typeof ContactIdentity>;

/**
 * Whose data a tool shows or changes: anyone's (a catalog, opening hours), only that of who is writing, which APX makes
 * sure of, or whatever the agent works out from the chat and its owner's instructions (`told`), which APX does not check.
 */
export const AttentionData = z.enum(["public", "own", "told"]);
export type AttentionData = z.infer<typeof AttentionData>;
export const AttentionMode = z.enum(["alone", "ask"]);
export type AttentionMode = z.infer<typeof AttentionMode>;

const ParamName = z.string().min(1).max(200);
/**
 * Where the answer says whose it is. APX compares it with who is writing before the agent reads anything; an answer that
 * does not say, or says someone else, is told as not found.
 */
/** How many values of an answer the owner is shown to choose from. */
export const ANSWER_FIELDS = 150;
export const AttentionProof = z
  .object({
    /** The names that lead to the value; inside a list, every item has to say it. */
    path: z.array(z.string().min(1).max(200)).min(1).max(12),
    from: ContactIdentity,
    /** Country code of the phone numbers the service keeps without one. */
    country: z
      .string()
      .regex(/^[1-9]\d{0,2}$/)
      .optional(),
    /** The only values of the answer the agent reads, as the owner left them marked; one that comes later is left out. */
    reads: z
      .array(z.array(z.string().max(200)).min(1).max(12))
      .min(1)
      .max(ANSWER_FIELDS),
  })
  .strict();
export type AttentionProof = z.infer<typeof AttentionProof>;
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
    /** Only for reading: the answer has to say it belongs to who is writing. */
    proof: AttentionProof.optional(),
    mode: AttentionMode,
    /** Calls each contact gets in 24 hours. */
    per_day: z.number().int().min(1).max(200),
  })
  .strict();
export type AttentionChoice = z.infer<typeof AttentionChoice>;

/** Why a tool always asks (it moves money, or writes to someone else), or cannot be allowed at all. */
export const AttentionLock = z.enum(["money", "others"]);
export type AttentionLock = z.infer<typeof AttentionLock>;
export const AttentionBlock = z.enum(["unclear_inputs"]);
export type AttentionBlock = z.infer<typeof AttentionBlock>;

const Param = z.object({
  name: z.string(),
  description: z.string().optional(),
  type: z.string().optional(),
  required: z.boolean(),
  /** It says whose data is asked for: with `own` and `public`, filled in by the core or never sent. */
  personal: z.boolean(),
  /** With `told`, the agent may fill it in from the chat. */
  sayable: z.boolean(),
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
  /** What it is now: allowing or trying it says which one the owner saw, and is refused if it changed since. */
  seen: z.string(),
  title: z.string(),
  description: z.string().optional(),
  reads: z.boolean(),
  params: z.array(Param),
  /** Where the owner starts from; absent when it cannot be allowed, or only by what the agent is told (`told_ok`). */
  suggested: AttentionChoice.optional(),
  /** Inputs `suggested` leaves out because anything can be written in them: the owner opens each, or nobody. */
  doubts: z.array(z.string()).default([]),
  /**
   * It shows someone's things and nothing it is asked says whose: `suggested` works once the owner points at what in the
   * answer does (`proof`, found with `attention.try`).
   */
  needs_proof: z.boolean(),
  /** The owner may say that what it shows is for anyone. */
  public_ok: z.boolean(),
  /** The owner may leave whose it is to the agent and the chat; APX checks nothing then. */
  told_ok: z.boolean(),
  /** It asks every time, whatever the owner would choose. */
  always_asks: AttentionLock.optional(),
  /** What it does stays done: said before it is let go alone. */
  cannot_undo: z.boolean(),
  blocked: AttentionBlock.optional(),
  /** The grant it already has with this agent or account. */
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

/** Who has the tool: one agent, wherever it answers, or an account, whichever agent answers there. */
const HELD_BY = { agent: Id.optional(), channel: z.string().min(1).max(32).optional() };
const heldByOne = (p: { agent?: string | undefined; channel?: string | undefined }) =>
  (p.agent === undefined) !== (p.channel === undefined);
const HELD_BY_ONE = "an agent or a channel, one of them";

const ContactCodeInfo = z.object({
  code: z.string(),
  services: z.array(z.string()),
  /** Accounts where they have an address linked after the code was written: it does not count there until set again. */
  left_out: z.array(z.string()),
});

export const attentionMethods = {
  "attention.tools": deferMethod({
    params: () => z.object(HELD_BY).strict().refine(heldByOne, HELD_BY_ONE),
    result: () =>
      z.object({
        tools: z.array(AttentionTool),
        /** Where it answers other people; the account itself, for its own. */
        accounts: z.array(z.object({ id: z.string(), label: z.string(), type: z.string() })),
      }),
    effect: false,
    access: "human",
  }),
  /**
   * The connected services it could be given tools of, without starting any, and how many the owner made. An account can
   * take them from any project (`project`, its name).
   */
  "attention.services": deferMethod({
    params: () => z.object(HELD_BY).strict().refine(heldByOne, HELD_BY_ONE),
    result: () =>
      z.object({
        services: z.array(z.object({ id: z.string(), name: z.string(), project: z.string().optional() })),
        own: z.number().int(),
      }),
    effect: false,
    access: "human",
  }),
  /** One service's tools (`own`: those the owner made), each with where the owner would start from. Starts the service. */
  "attention.offers": deferMethod({
    params: () =>
      z
        .object({ ...HELD_BY, service: z.string().min(1) })
        .strict()
        .refine(heldByOne, HELD_BY_ONE),
    result: () => z.object({ tools: z.array(AttentionOffer), error: z.string().optional() }),
    effect: true,
    access: "human",
  }),
  /** Allows one tool, or changes how it is allowed. */
  "attention.allow": deferMethod({
    params: () =>
      z
        .object({
          ...HELD_BY,
          service: z.string().min(1),
          tool: z.string().min(1),
          seen: z.string().min(1),
          choice: AttentionChoice,
        })
        .strict()
        .refine(heldByOne, HELD_BY_ONE),
    result: () => z.object({ tool: AttentionTool }),
    effect: true,
    access: "human",
  }),
  /**
   * Runs a reading tool once for the owner, with values of theirs, to see what it answers and which of it says whose it
   * is. Nothing of it reaches an agent.
   */
  "attention.try": deferMethod({
    params: () =>
      z
        .object({
          ...HELD_BY,
          service: z.string().min(1),
          tool: z.string().min(1),
          seen: z.string().min(1),
          args: z.record(ParamName, z.union([z.string().max(2000), z.number(), z.boolean()])).default({}),
        })
        .strict()
        .refine(heldByOne, HELD_BY_ONE),
    result: () =>
      z.object({
        /** Its plain values, those that look like a person's first; empty when it answers in prose. */
        fields: z.array(
          z.object({
            path: z.array(z.string()),
            value: z.string(),
            whose: ContactIdentity.optional(),
            /** How many names of the path lead to a part, or to the value itself, that may be about somebody else. */
            people: z.array(z.number().int()),
          }),
        ),
        text: z.string().optional(),
        error: z.string().optional(),
      }),
    effect: true,
    access: "human",
  }),
  "attention.remove": deferMethod({
    params: () =>
      z
        .object({ ...HELD_BY, id: z.string().min(1) })
        .strict()
        .refine(heldByOne, HELD_BY_ONE),
    result: () => z.object({ removed: z.boolean() }),
    effect: true,
    access: "human",
  }),
  /** The agent's hats, and which ones the owner marked for when it serves other people. */
  "attention.hats": deferMethod({
    params: () => z.object({ agent: Id }).strict(),
    result: () =>
      z.object({
        hats: z.array(
          z.object({
            id: Id,
            name: z.string(),
            about: z.string(),
            serves: z.boolean(),
            /** It was marked and its words changed since: off until marked again. */
            changed: z.boolean(),
            /** What it tells the agent, for the owner to read before marking it. */
            words: z.string(),
            /** Those words, to say which ones were read (`attention.hats.mark`). */
            seen: z.string(),
          }),
        ),
      }),
    effect: false,
    access: "human",
  }),
  /** `seen`: needed to mark it, and refused when its words are no longer those. */
  "attention.hats.mark": deferMethod({
    params: () => z.object({ agent: Id, hat: Id, serves: z.boolean(), seen: z.string().optional() }).strict(),
    result: () => z.object({ serves: z.boolean() }),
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
