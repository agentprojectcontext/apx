// Public comments on the owner's posts (Instagram). Each author has one chat of their own, whatever posts they comment
// on, and each comment is answered on itself. Unless the owner lets the account publish alone, a new author is
// supervised: the agent drafts, the owner publishes.
// See DECISIONS.md#d-362
import type { ChannelRooms, Thread } from "@apx/protocol";
import { commentText, receivedComment } from "@apx/protocol/comment-block";
import { COMMENTS_ROOM } from "@apx/protocol/comment-mode";
import type { Inbound } from "../domain/channels.ts";
import { withinHours } from "../domain/hours.ts";
import { answersOthers } from "../domain/others.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import type { PostAbout } from "../domain/threads.ts";
import type { InternalCall } from "../rpc/internal.ts";
import { agentProject, contactAnswerer } from "./agent-project.ts";
import type { TellOwner } from "./owner-notices.ts";
import { quietMessage } from "./quiet-message.ts";
import { commentDraft, type Suggestions } from "./suggestions.ts";
import { channelTexts } from "./texts.ts";
import type { ChannelConfig } from "./types.ts";

const HOUR_MS = 3600_000;
/** The posts a chat remembers what they are about. */
const POSTS_KEPT = 10;

/**
 * The account began or stopped publishing alone: it goes for everyone who only writes there, as the owner reads it in the
 * settings. Someone who also writes on another account keeps what the owner chose for them.
 */
export function followAccount(store: Store, id: string, before: ChannelRooms | undefined, now?: ChannelRooms): void {
  const was = Boolean(before?.comments_alone);
  const alone = Boolean(now?.comments_alone);
  if (was === alone) return;
  for (const p of store.persons.list())
    if (
      p.role === "contact" &&
      !p.muted &&
      p.addresses.length > 0 &&
      p.addresses.every((a) => a.channel === id) &&
      Boolean(p.supervised) === !was
    )
      store.persons.update(p.id, { supervised: !alone });
}

export function createComments(deps: {
  store: Store;
  call: InternalCall;
  tell: TellOwner;
  suggestions: Pick<Suggestions, "comment" | "left">;
  /** What the platform says a post is about; undefined when it cannot be read. */
  post(channel: string, id: string): Promise<PostAbout | undefined>;
  /** Whether the account has what it takes to publish: without it, every reply is a draft. */
  publishes(channel: string): boolean;
  now: () => Date;
}) {
  const { store } = deps;
  const keep = quietMessage(store);
  const answered = new Map<string, number[]>();
  const capped = new Set<string>();
  const taking = new Map<string, Promise<void>>();

  /** Each comment answered costs a model call: past the account's hourly limit they are only kept, told once. */
  function overLimit(cfg: ChannelConfig, settings: ChannelRooms): boolean {
    const now = deps.now().getTime();
    const times = (answered.get(cfg.id) ?? []).filter((t) => now - t < HOUR_MS);
    const over = times.length >= settings.limits.room_replies_per_hour;
    answered.set(cfg.id, over ? times : [...times, now]);
    if (!over) capped.delete(cfg.id);
    else if (!capped.has(cfg.id)) {
      capped.add(cfg.id);
      deps.tell({ text: channelTexts(store).accountCap(cfg.label) }, { level: "warn", title: cfg.label });
    }
    return over;
  }

  function authorOf(cfg: ChannelConfig, m: Inbound) {
    const known = store.persons.byAddress(cfg.id, m.sender.id);
    if (known) return known;
    const name = m.sender.name.slice(0, 80);
    return store.tx(() => {
      const p = store.persons.create({ name, role: "contact" });
      store.persons.link(p.id, { channel: cfg.id, external_id: m.sender.id, label: name });
      return cfg.rooms?.comments_alone ? p : (store.persons.update(p.id, { supervised: true }) ?? p);
    });
  }

  function chatOf(cfg: ChannelConfig, m: Inbound, person: { id: string; name: string }, agent: string): Thread {
    return (
      store.threads.byConversation(cfg.id, m.sender.id) ??
      store.threads.create({
        kind: "channel",
        title: person.name,
        agent_ids: [agent],
        project_id: agentProject(store, agent),
        channel: { id: cfg.id, conversation: m.sender.id, person_id: person.id },
      })
    );
  }

  async function take(cfg: ChannelConfig, m: Inbound, rowId: string): Promise<"done" | "ignored"> {
    const settings = cfg.rooms;
    const room = settings?.rooms.find((r) => r.id === COMMENTS_ROOM);
    if (!m.comment || !settings || settings.off || !room || !m.text.trim()) return "ignored";
    let person = authorOf(cfg, m);
    if (person.role !== "contact") return "ignored";
    // Someone known from before their comments had a chat goes by the account's way too, until the owner says otherwise.
    const first = !store.threads.byConversation(cfg.id, m.sender.id);
    if (first && !settings.comments_alone && !person.supervised && person.addresses.every((a) => a.channel === cfg.id))
      person = store.persons.update(person.id, { supervised: true }) ?? person;
    const thread = chatOf(cfg, m, person, contactAnswerer(store, cfg, { agent_id: person.agent_id ?? room.agent_id }));
    const { id: post, kind, parent } = m.comment;
    const ref = m.ref ?? m.external_id;
    const known = store.threads.context(thread.id).comments?.posts[post];
    const about = known ?? (await deps.post(cfg.id, post));
    const posts = store.threads.context(thread.id).comments?.posts ?? {};
    if (about) delete posts[post];
    const kept = Object.entries(posts).slice(about ? 1 - POSTS_KEPT : -POSTS_KEPT);
    store.threads.mergeContext(thread.id, {
      comments: { posts: Object.fromEntries(about ? [...kept, [post, about] as const] : kept) },
      reply_to: { channel: cfg.id, conversation: m.sender.id, message: ref },
    });
    const text = commentText({ kind, post, id: ref, parent, link: about?.link, body: m.text.trim() });
    const latest = (messageId: string) =>
      store.threads.mergeContext(thread.id, {
        their_last: { channel: cfg.id, conversation: m.sender.id, ref, message_id: messageId },
      });
    const quiet =
      room.mode === "read" ||
      person.muted ||
      !answersOthers(store, cfg.owner_only || settings.owner_only, person.agent_id) ||
      overLimit(cfg, settings);
    const closed = Boolean(cfg.hours && !withinHours(cfg.hours, deps.now(), ownerTimeZone(store)));
    // Out of hours nothing is published by itself: the owner still gets the draft.
    if (quiet || closed || person.supervised || !deps.publishes(cfg.id)) {
      latest(keep(thread.id, cfg.id, person, text, [], quiet ? undefined : {}));
      if (!quiet) deps.suggestions.comment(cfg, person, m.sender.id, thread.id, { ref, said: m.text.trim() });
      return "done";
    }
    const sent = await deps.call(
      "threads.send",
      { thread: thread.id, text, mode: "queue" },
      {
        actor: "agent",
        channel: {
          id: cfg.id,
          conversation: m.sender.id,
          message: ref,
          source_message: m.external_id,
          person_id: person.id,
          name: person.name,
          role: "contact",
        },
      },
      `channel:${rowId}`,
    );
    latest(sent.message.id);
    return "done";
  }

  /**
   * What a turn's answer publishes, or undefined when it is the owner's to see first: the agent asked for that, or left
   * a label with nothing after it. Everyone reads it, so nothing but the reply goes out.
   */
  function toPublish(cfg: ChannelConfig, thread: Thread, ref: string | undefined, out: string): string | undefined {
    const { text, why } = commentDraft(out);
    if (text) return text;
    const { conversation = "", person_id } = thread.channel ?? {};
    const person = person_id ? store.persons.get(person_id) : undefined;
    const theirs = store.messages
      .list(thread.id)
      .flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [receivedComment(p.text)] : [])))
      .findLast((c) => c?.id === ref);
    if (person && ref && theirs)
      deps.suggestions.left(cfg, person, conversation, thread, { ref, said: theirs.body }, why);
    return undefined;
  }

  return {
    toPublish,
    /** One author's comments are taken in the order they came, however long reading a post takes. */
    handle(cfg: ChannelConfig, m: Inbound, rowId: string): Promise<"done" | "ignored"> {
      const key = `${cfg.id}\n${m.sender.id}`;
      const next = (taking.get(key) ?? Promise.resolve()).then(() => take(cfg, m, rowId));
      const settled = next.then(
        () => {},
        () => {},
      );
      taking.set(key, settled);
      void settled.then(() => {
        if (taking.get(key) === settled) taking.delete(key);
      });
      return next;
    },
  };
}
