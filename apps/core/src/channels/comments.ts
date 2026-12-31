// Public comments on the owner's posts (Instagram). Each post has one chat with everyone's comments, and each comment
// gets a reply of its own, tied to it: the owner publishes, edits or drops it. Unless they let the account publish
// alone, nothing goes out by itself. See DECISIONS.md#d-363 and #d-364
import type { ChannelRooms, Thread } from "@apx/protocol";
import { commentText, receivedComment } from "@apx/protocol/comment-block";
import { COMMENTS_ROOM } from "@apx/protocol/comment-mode";
import type { Inbound } from "../domain/channels.ts";
import { withinHours } from "../domain/hours.ts";
import { answersOthers } from "../domain/others.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import { type PostAbout, previewOf } from "../domain/threads.ts";
import { untrusted } from "../tools/result.ts";
import { agentProject, contactAnswerer } from "./agent-project.ts";
import type { TellOwner } from "./owner-notices.ts";
import { quietMessage } from "./quiet-message.ts";
import { keptDraft, type Suggestions } from "./suggestions.ts";
import { channelTexts } from "./texts.ts";
import type { ChannelConfig } from "./types.ts";

const HOUR_MS = 3600_000;
const TITLE_CHARS = 60;

/** The first line of a post's text, short enough to name its chat. */
function firstWords(caption = ""): string {
  const line = caption.trim().split("\n")[0]?.trim() ?? "";
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS).trimEnd()}…` : line;
}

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
  tell: TellOwner;
  suggestions: Pick<Suggestions, "comment">;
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

  function authorOf(cfg: ChannelConfig, sender: Inbound["sender"]) {
    const known = store.persons.byAddress(cfg.id, sender.id);
    if (known) return known;
    const name = sender.name.slice(0, 80);
    return store.tx(() => {
      const p = store.persons.create({ name, role: "contact" });
      store.persons.link(p.id, { channel: cfg.id, external_id: sender.id, label: name });
      return cfg.rooms?.comments_alone ? p : (store.persons.update(p.id, { supervised: true }) ?? p);
    });
  }

  /** A post is named by its text, or by its first comment while the text is not known: "Reel" alone tells none apart. */
  function postTitle(kind: string, about: PostAbout | undefined, comment: string): string {
    const t = channelTexts(store);
    return t.postTitle(kind, firstWords(about?.caption) || t.quote(firstWords(comment)));
  }

  /** The post's chat, made with its first comment. */
  function chatOf(
    cfg: ChannelConfig,
    post: { id: string; kind: string },
    about: PostAbout | undefined,
    comment: string,
  ): Thread {
    const room = cfg.rooms?.rooms.find((r) => r.id === COMMENTS_ROOM);
    const agent = contactAnswerer(store, cfg, { agent_id: room?.agent_id });
    const known = store.threads.byConversation(cfg.id, post.id);
    if (known)
      return known.agent_ids[0] === agent ? known : store.threads.handTo(known, agent, agentProject(store, agent));
    return store.tx(() => {
      const made = store.threads.create({
        kind: "channel",
        title: postTitle(post.kind, about, comment),
        agent_ids: [agent],
        project_id: agentProject(store, agent),
        channel: { id: cfg.id, conversation: post.id },
      });
      store.threads.mergeContext(made.id, { post: { kind: post.kind, ...about } });
      return store.threads.get(made.id) ?? made;
    });
  }

  /** What a post is about, once it is known: its chat takes its name and its link. */
  function learn(thread: Thread, about: PostAbout): void {
    const post = store.threads.context(thread.id).post;
    if (!post) return;
    store.threads.mergeContext(thread.id, { post: { ...post, ...about } });
    if (about.caption) store.threads.patch(thread.id, { title: postTitle(post.kind, about, "") }, false);
  }

  const unknown = (thread: Thread) => {
    const post = store.threads.context(thread.id).post;
    return Boolean(post) && post?.link === undefined && post?.caption === undefined;
  };

  async function take(cfg: ChannelConfig, m: Inbound): Promise<"done" | "ignored"> {
    const settings = cfg.rooms;
    const room = settings?.rooms.find((r) => r.id === COMMENTS_ROOM);
    if (!m.comment || !settings || settings.off || !room || !m.text.trim()) return "ignored";
    const person = authorOf(cfg, m.sender);
    if (person.role !== "contact") return "ignored";
    const { id: post, kind, parent } = m.comment;
    const ref = m.ref ?? m.external_id;
    const before = store.threads.byConversation(cfg.id, post);
    const read = !before || unknown(before) ? await deps.post(cfg.id, post) : undefined;
    const thread = chatOf(cfg, { id: post, kind }, read, m.text);
    if (before && read) learn(thread, read);
    const link = read?.link ?? store.threads.context(thread.id).post?.link;
    const said = m.text.trim();
    const quiet =
      room.mode === "read" ||
      person.muted ||
      !answersOthers(store, cfg.owner_only || settings.owner_only, person.agent_id) ||
      overLimit(cfg, settings);
    keep(
      thread.id,
      cfg.id,
      person,
      commentText({ kind, post, id: ref, parent, link, body: said }),
      [],
      quiet ? undefined : {},
    );
    store.threads.patch(thread.id, { preview: previewOf(`${person.name}: ${said}`) });
    if (quiet) return "done";
    // Out of hours nothing is published by itself: the owner still gets the draft.
    const closed = Boolean(cfg.hours && !withinHours(cfg.hours, deps.now(), ownerTimeZone(store)));
    deps.suggestions.comment(cfg, person, m.sender.id, thread.id, {
      ref,
      said,
      agent: contactAnswerer(store, cfg, { agent_id: person.agent_id ?? room.agent_id }),
      alone: () => {
        const now = store.settings.read("channels").find((c) => c.id === cfg.id);
        return Boolean(
          now?.enabled &&
            now.rooms?.comments_alone &&
            !closed &&
            !store.persons.get(person.id)?.supervised &&
            deps.publishes(cfg.id),
        );
      },
    });
    return "done";
  }

  /**
   * Comments kept in other ways go to their posts' chats, each with its draft and its published reply: the ones of one
   * chat per person, and before that, of one chat for the whole account. A chat left with nothing is removed. Anything
   * else in it (the owner's words to the agent) keeps it.
   */
  function splitPosts(cfg: ChannelConfig): void {
    // Oldest first: a post with no text known is named by its first comment.
    const chats = store.threads.list({ include_archived: true, limit: null });
    for (const thread of chats.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      if (thread.channel?.id !== cfg.id) continue;
      if (thread.channel.conversation === COMMENTS_ROOM) store.tx(() => adoptRoom(cfg, thread));
      else if (!thread.channel.person_id || !store.threads.context(thread.id).comments) continue;
      store.tx(() => split(cfg, thread));
    }
  }

  /** The account's one chat of comments: who wrote each becomes a contact, and what the agent wrote back, its draft. */
  function adoptRoom(cfg: ChannelConfig, room: Thread): void {
    const said = new Map<string, { person: string; body: string }>();
    const drafts: string[] = [];
    for (const m of store.messages.list(room.id, Number.MAX_SAFE_INTEGER)) {
      const text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
      if (m.author.kind === "person") {
        const c = receivedComment(text);
        if (!c) continue;
        const sender = { id: m.author.id.replace(`${cfg.id}:`, ""), name: m.author.name };
        const person = store.persons.get(m.author.id) ?? authorOf(cfg, sender);
        store.messages.sign(m.id, { ...m.author, id: person.id });
        said.set(c.id, { person: person.id, body: c.body });
      } else if (m.author.kind === "agent") {
        const draft = keptDraft(text);
        const to = draft && said.get(draft.comment);
        if (!draft || !to) continue;
        store.suggestions.add({
          person_id: to.person,
          thread_id: room.id,
          channel: cfg.id,
          agent_id: m.author.id,
          said: [to.body],
          text: draft.text,
          error: draft.text ? undefined : draft.why,
          model: m.model,
          comment: draft.comment,
        });
        drafts.push(m.id);
      }
    }
    store.messages.drop(room.id, drafts);
  }

  function split(cfg: ChannelConfig, from: Thread): void {
    const posts = store.threads.context(from.id).comments?.posts ?? {};
    const messages = store.messages.list(from.id, Number.MAX_SAFE_INTEGER);
    const drafts = store.suggestions.list({ thread: from.id, limit: Number.MAX_SAFE_INTEGER });
    const theirs = messages.filter((m) => m.author.kind === "person");
    const unread = new Set(from.unread ? theirs.slice(-from.unread).map((m) => m.id) : []);
    const touched = new Map<string, number>();
    let moved = 0;
    for (const m of messages) {
      const text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
      const c = m.author.kind === "person" ? receivedComment(text) : undefined;
      if (!c || m.author.kind !== "person") continue;
      const about = posts[c.post] ?? (c.link ? { link: c.link } : undefined);
      const chat = chatOf(cfg, { id: c.post, kind: c.kind }, about, c.body);
      if (about && unknown(chat)) learn(chat, about);
      const its = drafts.filter((s) => s.comment === c.id);
      const replies = its.flatMap((s) => (s.message_id ? [s.message_id] : []));
      store.threads.takeMessages(
        chat.id,
        [m.id, ...replies],
        its.map((s) => s.id),
      );
      store.modelLog.append(chat.id, undefined, [
        { role: "user", content: untrusted("channel_message", { from: m.author.name, channel: cfg.id }, text) },
      ]);
      moved += 1 + replies.length;
      touched.set(chat.id, (touched.get(chat.id) ?? 0) + Number(unread.has(m.id)));
    }
    for (const [id, fresh] of touched) {
      const last = store.messages.list(id).findLast((m) => m.author.kind === "person");
      const said = last?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n") ?? "";
      if (last?.author.kind !== "person") continue;
      store.threads.settle(
        id,
        last.created_at,
        previewOf(`${last.author.name}: ${receivedComment(said)?.body ?? said}`),
      );
      store.threads.patch(id, { unread: (store.threads.get(id)?.unread ?? 0) + fresh }, false);
    }
    store.threads.mergeContext(from.id, { comments: undefined, reply_to: undefined, their_last: undefined });
    if (moved < messages.length) return;
    // Its turns, if it had any, are the record of what they cost: it is put away instead.
    if (store.runs.list(from.id, 1).length) store.threads.arrange(from.id, { archived: true });
    else store.threads.remove([from.id]);
  }

  return {
    splitPosts,
    /** The posts nothing was known about, asked again: the account may have just got its access token. */
    async describe(cfg: ChannelConfig): Promise<void> {
      if (!deps.publishes(cfg.id)) return;
      for (const thread of store.threads.list({ limit: null })) {
        if (thread.channel?.id !== cfg.id || !unknown(thread)) continue;
        const about = await deps.post(cfg.id, thread.channel.conversation);
        if (about) learn(thread, about);
      }
    },
    /** A post's comments are taken in the order they came, however long reading what it is about takes. */
    handle(cfg: ChannelConfig, m: Inbound): Promise<"done" | "ignored"> {
      const key = `${cfg.id}\n${m.comment?.id}`;
      const next = (taking.get(key) ?? Promise.resolve()).then(() => take(cfg, m));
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
