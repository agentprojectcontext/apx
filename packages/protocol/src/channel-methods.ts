// Adding a channel account and a contact: the core names the account and fills in what a new one starts with, so
// every client makes them the same way. See DECISIONS.md#d-205
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { ChannelBlock, ChannelEmail, ChannelInfo, ChannelPlan, ChannelType, Id, Person } from "./domain.ts";
import { CHANNEL_LINES } from "./new-account.ts";

/** An agent made to answer people: its name, its face, and how it is with them (`channels.guide` keeps it). */
const NewAnswerer = {
  name: z.string().trim().min(1).max(60).optional(),
  blob: z.string().max(40).optional(),
  personality: z.string().trim().max(12_000).optional(),
};
/** Who answered before a change, to put it back: the account's, or each of these people's (none: the account's). */
const AnsweredBefore = z
  .object({
    agent: Id.optional(),
    /** The account answered only the owner. */
    owner_only: z.boolean().optional(),
    /** The agent that took over was made then. */
    made: z.boolean(),
    people: z.array(z.object({ person: Id, agent: Id.optional() }).strict()).max(500),
  })
  .strict();

export const channelMethods = {
  /** Explicit, quiet recovery of one page of a mailbox's retained history; never changes the live cursor. */
  "channels.email_history": deferMethod({
    params: () =>
      z
        .object({
          channel: z.string().min(1).max(32),
          after_uid: z.number().int().nonnegative().default(0),
          uidvalidity: z.number().int().positive().optional(),
          limit: z.number().int().min(1).max(50).default(25),
        })
        .strict(),
    result: () =>
      z.object({
        uidvalidity: z.number().int().positive(),
        next_uid: z.number().int().nonnegative(),
        has_more: z.boolean(),
        scanned: z.number().int().nonnegative(),
        stored: z.number().int().nonnegative(),
        already_seen: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
      }),
    effect: true,
    access: "human",
  }),
  /**
   * A new account of a chat app, answered by the super-agent: the core gives it its id (the app's name for the first,
   * a random one after it, never its number or token) and its name. It is kept once it has connected; one never
   * connected is dropped when the core starts again. iMessage is one per Mac.
   */
  "channels.add": deferMethod({
    params: () =>
      z
        .object({
          type: ChannelType,
          label: z.string().max(60).optional(),
          self_owner: z.boolean().optional(),
          email: ChannelEmail.optional(),
          // A Google service account key travels whole (about 2.3 KB).
          token: z.string().min(8).max(8000).optional(),
        })
        .strict(),
    result: () =>
      z.object({
        id: z.string(),
        channels: z.array(ChannelInfo),
      }),
    effect: true,
    access: "human",
  }),
  /**
   * The last step of a new account: whose it is and who answers there. Until then nobody but the owner is answered. A new
   * agent is made here, only to answer people, and `thread` is a chat with whoever answers, opened by them.
   */
  "channels.finish": deferMethod({
    params: () =>
      z
        .object({
          id: z.string().min(1).max(32),
          line: z.enum(CHANNEL_LINES),
          answers: z.discriminatedUnion("kind", [
            z
              .object({ kind: z.literal("new") })
              .extend(NewAnswerer)
              .strict(),
            z.object({ kind: z.literal("agent"), agent: Id }).strict(),
            z.object({ kind: z.literal("nobody") }).strict(),
          ]),
        })
        .strict(),
    result: () => z.object({ channels: z.array(ChannelInfo), thread: Id.optional() }),
    effect: true,
    access: "human",
  }),
  /**
   * Leaves an account already in use, or only some of its contacts, to an agent that answers people: one the owner has
   * (`agent`), or a new one made here. It is all done or nothing is, and `before` is what `channels.answerer_back` takes.
   */
  "channels.answerer": deferMethod({
    params: () =>
      z
        .object({
          id: z.string().min(1).max(32),
          agent: Id.optional(),
          /** Only these contacts of the account; without it, everyone who has no agent of their own. */
          people: z.array(Id).min(1).max(500).optional(),
        })
        .extend(NewAnswerer)
        .strict(),
    result: () => z.object({ channels: z.array(ChannelInfo), agent: Id, before: AnsweredBefore }),
    effect: true,
    access: "human",
  }),
  /**
   * Undoes `channels.answerer`: whoever still has that agent goes back to who answered them. One made then that never
   * answered is not kept.
   */
  "channels.answerer_back": deferMethod({
    params: () => z.object({ id: z.string().min(1).max(32), agent: Id, before: AnsweredBefore }).strict(),
    result: () => z.object({ channels: z.array(ChannelInfo) }),
    effect: true,
    access: "human",
  }),
  /** The chat where the owner sets up how an account answers people, with the agent that answers there. */
  "channels.setup": deferMethod({
    params: () => z.object({ id: z.string().min(1).max(32) }).strict(),
    result: () => z.object({ thread: Id }),
    effect: true,
    access: "human",
  }),
  /**
   * Turns on what the agent proposed there (`ChannelPlan`), as the owner read it. A tool that changed since, or that
   * needs a decision of theirs, stays out and is marked in the plan.
   */
  "channels.setup.apply": deferMethod({
    params: () => z.object({ message: Id, plan: Id }).strict(),
    result: () => z.object({ part: ChannelPlan, channels: z.array(ChannelInfo) }),
    effect: true,
    access: "human",
  }),
  /** A new contact with their address on a channel, both or neither; an address already someone's is refused. */
  "contacts.add": deferMethod({
    params: () =>
      z
        .object({
          channel: z.string().min(1).max(32),
          name: z.string().trim().min(1).max(80),
          address: z.string().trim().min(3).max(80),
        })
        .strict(),
    result: () => Person,
    effect: true,
    access: "human",
  }),
  /**
   * How an agent serves people who are not the owner: the only words of its own its turns with them read. Kept in APX,
   * never in the project's agent file, which others may edit.
   */
  "channels.guide": deferMethod({
    params: () => z.object({ agent: Id }).strict(),
    result: () => z.object({ text: z.string() }),
    effect: false,
    access: "human",
  }),
  "channels.guide.set": deferMethod({
    params: () => z.object({ agent: Id, text: z.string().trim().max(12_000) }).strict(),
    result: () => z.object({ text: z.string() }),
    effect: true,
    access: "human",
  }),
  /** Everyone blocked, on one account or on all of them, the newest first. */
  "channels.blocks": deferMethod({
    params: () => z.object({ channel: z.string().min(1).max(32).optional() }).strict(),
    /** `covers`: which block each contact's address there falls under, however the owner wrote it. */
    result: () => z.object({ blocks: z.array(ChannelBlock), covers: z.record(z.string(), z.string()) }),
    effect: false,
    access: "human",
  }),
  /**
   * Blocks people on an account by number, username, mail or id, whether they wrote before or not: what they send is
   * dropped as it arrives. An open chat of theirs is archived. Each address that could not be read says why.
   */
  "channels.block": deferMethod({
    params: () =>
      z
        .object({
          channel: z.string().min(1).max(32),
          addresses: z.array(z.string().trim().min(1).max(254)).min(1).max(500),
          /** They are the ids of people who wrote, as the app lists them, not something the owner typed. */
          ids: z.boolean().optional(),
        })
        .strict(),
    result: () =>
      z.object({
        blocks: z.array(ChannelBlock),
        refused: z.array(z.object({ address: z.string(), reason: z.string() })),
      }),
    effect: true,
    access: "human",
  }),
  /** Takes someone off the blocked list: the chat the block archived comes back, and they are heard again. */
  "channels.unblock": deferMethod({
    params: () => z.object({ id: Id }).strict(),
    result: () => z.object({ removed: z.boolean() }),
    effect: true,
    access: "human",
  }),
  /** Blocks a contact on every account they have an address on, or (`blocked` false) lets them in again. */
  "contacts.block": deferMethod({
    params: () => z.object({ person: Id, blocked: z.boolean() }).strict(),
    result: () => Person,
    effect: true,
    access: "human",
  }),
} as const;
