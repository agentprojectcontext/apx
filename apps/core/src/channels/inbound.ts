// What arrives on a channel. Who wrote (an exact address match) decides where the words go: the owner's thread, a
// contact's sealed thread, or a pairing request for a stranger. Button presses decide only when the owner presses them.

import { CHANNEL_DEFAULTS, channelKindRules, type Thread } from "@apx/protocol";
import type { Bus } from "../bus.ts";
import { chatAnswered } from "../car/wording.ts";
import type { AuxAbout } from "../domain/aux-calls.ts";
import {
  type Inbound,
  type InboundAction,
  type InboundReaction,
  ownerActsOn,
  type Presentation,
} from "../domain/channels.ts";
import { type MediaRecord, partOfMedia } from "../domain/media.ts";
import { answersOthers } from "../domain/others.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import { newsAction } from "../news/entries.ts";
import type { InternalCall } from "../rpc/internal.ts";
import type { Services } from "../services/registry.ts";
import { saveUpload } from "../services/uploads.ts";
import { agentProject, answersInHome, contactAnswerer } from "./agent-project.ts";
import { asksToStop } from "./closers.ts";
import { createContactReporter } from "./contact-reports.ts";
import type { Delivery } from "./delivery.ts";
import { type Held, waitsForHours } from "./held.ts";
import { inboundFiles } from "./inbound-files.ts";
import { type Button, buttonId, inputPresentation, parseButton, ratingOf, shown } from "./notices.ts";
import type { ChannelNotice, TellOwner } from "./owner-notices.ts";
import { capturedSender, createPassiveMail } from "./passive-mail.ts";
import { quietMessage } from "./quiet-message.ts";
import { restoreMail } from "./restore-mail.ts";
import { type createRooms, roomsOff } from "./rooms.ts";
import type { Stickers } from "./stickers.ts";
import type { Suggestions } from "./suggestions.ts";
import { channelTexts } from "./texts.ts";
import { type ChannelConfig, contactAgentOf } from "./types.ts";

const HOUR_MS = 3600_000;
/** Pairing codes a channel sends to strangers per hour; past it, requests are only listed for the owner. */
const CODES_PER_HOUR = 10;
const LIVE = new Set(["submitted", "working", "input-required"]);
export function createInbound(deps: {
  store: Store;
  bus: Bus;
  home: string;
  log: Log;
  call: InternalCall;
  services: Services;
  delivery: Delivery;
  configs(): ChannelConfig[];
  /** Whether the owner blocked this sender; what they sent counts as dropped (blocks.ts). */
  drops(cfg: ChannelConfig, who: Inbound["sender"]): boolean;
  /** A notice for the owner: the tray, and their chat app. */
  tell: TellOwner;
  /** A notice in the app's attention tray only. */
  attention(n: ChannelNotice): void;
  /** The channel is the owner's own account: strangers are listed quietly, never answered. */
  ownAccount(channel: string): boolean;
  /** Messages in the public rooms the owner listed. */
  rooms: ReturnType<typeof createRooms>;
  /** Drafts for supervised contacts, and the owner answering one of them in their own words. */
  suggestions: Pick<Suggestions, "held" | "write" | "takeWriting">;
  stickers: Pick<Stickers, "keep">;
  /** The owner answers an input from this chat: its message there is not taken out when it settles. */
  answeredHere(inputId: string, at: { channel: string; conversation: string }, by: "button" | "text"): void;
  /** Replaces the buttons under a message sent on a channel; false when the channel cannot. */
  setButtons(channel: string, conversation: string, ref: string, buttons: Presentation["buttons"]): Promise<boolean>;
  /** Contacts' chats waiting for their channel's hours. */
  held: Pick<Held, "hold" | "release">;
  /** A cheap model's one-shot answer (the auxiliary model): whether a mail is worth an alert. */
  judge?: ((system: string, user: string, about: AuxAbout) => Promise<string | undefined>) | undefined;
  now: () => Date;
}) {
  const { store, log, call, delivery } = deps;
  const recent = new Map<string, number[]>();
  const paused = new Set<string>();
  /** Automatic answers each account gave its contacts in the last hour, and the accounts the owner was told about. */
  const answered = new Map<string, number[]>();
  const capped = new Set<string>();
  const codesSent = new Map<string, number[]>();
  const { report, reportMail, unanswered } = createContactReporter(deps);
  /** The options ticked so far on a multi-choice question, by input. */
  const ticked = new Map<string, Set<number>>();

  /**
   * Stores a one-to-one message (or one in a listed room, while the account's rooms are on) and handles it; other
   * groups are never stored nor answered.
   */
  function receive(channel: string, m: Inbound): void {
    if (!m.private && !m.room) return;
    const cfg = deps.configs().find((c) => c.id === channel);
    if (cfg && !m.private && roomsOff(cfg)) return;
    if (cfg && deps.drops(cfg, m.sender)) return;
    const id = store.channels.inbox.add(channel, m);
    if (id) queueMicrotask(() => void process({ id, channel, payload: m }));
  }

  async function process(row: {
    id: string;
    channel: string;
    payload: Inbound;
  }): Promise<"done" | "ignored" | "failed"> {
    try {
      // Blocked since it was stored (a restart in between), or old mail being brought in.
      const cfg = deps.configs().find((c) => c.id === row.channel);
      if (cfg && deps.drops(cfg, row.payload.sender)) {
        store.channels.inbox.forget(row.id);
        return "ignored";
      }
      if (row.payload.mail_handling) return passiveMail(row);
      const state = await route(row.channel, row.id, row.payload);
      if (state === "room_waiting") return "done";
      store.channels.inbox.done(row.id, state);
      return state;
    } catch (err) {
      const msg = errorMessage(err, 300);
      log.warn({ channel: row.channel, inbox: row.id, err: msg }, "channel message not handled");
      store.channels.inbox.done(row.id, "failed", msg);
      const text = channelTexts(store).notHandled(row.payload.sender.name, msg);
      if (row.payload.mail_handling !== "history")
        deps.tell({ text }, { level: "error", title: row.payload.sender.name });
      return "failed";
    }
  }

  async function route(channel: string, rowId: string, m: Inbound): Promise<"done" | "ignored" | "room_waiting"> {
    const cfg = deps.configs().find((c) => c.id === channel);
    if (!cfg) return "ignored";
    if (!m.private) return m.room ? deps.rooms.handle(cfg, m, rowId) : "ignored";
    if (m.action) {
      await action(channel, { conversation: m.conversation, sender: m.sender, data: m.action });
      return "done";
    }
    const found = store.persons.byAddress(cfg.id, m.sender.id);
    if (!found) return stranger(cfg, m, rowId);
    if (found.role === "blocked") return "ignored";
    const person = capturedSender(store, cfg, m, found);
    if (person === "stranger") return stranger(cfg, m, rowId);
    const owner = person.role === "owner";
    // Where the platform cannot vouch for the owner, their words only reach the super-agent to check: they answer and approve nothing here.
    const direct = owner && ownerActsOn(cfg.type);
    const thread = owner ? ownerThread(cfg, m.conversation) : contactThread(cfg, m.conversation, person);
    // Silenced, or on an account that answers only the owner: kept, never answered.
    const silenced = !owner && (person.muted || cfg.owner_only === true);
    // The super-agent answers only the owner and nobody else was chosen for them (DECISIONS.md#d-324).
    const nobody = !owner && !silenced && !answersOthers(store, thread.agent_ids[0] ?? contactAgentOf(cfg));
    const quiet = silenced || nobody;
    // A supervised contact costs a draft, not an answer: suggestions.ts keeps its own hourly cap.
    const supervised = !quiet && !owner && person.supervised;
    // Outside the channel's hours a contact's message waits, unanswered, for them to begin (held.ts).
    const waits = !quiet && !owner && waitsForHours(store, cfg, person, deps.now());
    if (!owner && !quiet && !supervised && !waits && overLimit(cfg, person.id, person.name)) return "ignored";
    let text = m.text;
    const attachments: string[] = [];
    let voice: MediaRecord | undefined;
    if (m.voice) {
      try {
        voice = saveUpload(deps.home, store, {
          name: "Voice note",
          mime: m.voice.mime,
          bytes: Buffer.from(m.voice.data, "base64"),
          thread: thread.id,
        });
        attachments.push(voice.id);
      } catch {
        text += "\n[voice note could not be accepted: invalid type, contents or size]";
      }
      if (voice && !quiet) text = await heard(m, thread.id, voice);
    }
    const files = await inboundFiles(deps, cfg.type, thread.id, m.files, quiet, text, attachments);
    text = files.text;
    const provenance = files.notes.length ? { attachmentNotes: files.notes } : undefined;
    // A silenced contact keeps its files without transcription, a model call or a work-folder copy.
    if (quiet) {
      const said = m.voice ? `${text ? `${text}\n` : ""}[voice note]` : text;
      const kept = keepQuiet(
        thread.id,
        cfg.id,
        person,
        said,
        attachments,
        person.muted
          ? undefined
          : { answered: nobody ? "no: no agent was chosen to answer them" : "no: this account answers only its owner" },
        provenance,
      );
      keepMail(thread.id, m, kept);
      if (nobody) unanswered(cfg, person, m.sender.id, said, thread.id, kept);
      else if (person.unreviewed) report(cfg, person, m.sender.id, said, thread.id, kept);
      return "done";
    }
    if (waits) {
      const said = text.trim() || (attachments.length ? "[attached files]" : "[empty message]");
      const note = { answered: "not yet: it came outside the channel's attention hours" };
      theirLast(thread.id, cfg.id, m, keepQuiet(thread.id, cfg.id, person, said, attachments, note, provenance));
      deps.held.hold(cfg, person, thread.id, m.conversation, m.sender.id);
      return "done";
    }
    if (!owner) deps.held.release(thread.id);
    // Supervised: kept unanswered, and the owner gets the reply the agent would send.
    if (supervised) {
      const said = text.trim() || (attachments.length ? "[attached files]" : "[empty message]");
      theirLast(thread.id, cfg.id, m, keepQuiet(thread.id, cfg.id, person, said, attachments, {}, provenance));
      deps.suggestions.held(cfg, person, m.sender.id, thread.id);
      return "done";
    }
    // After "I'll answer" on a draft, even an "ok" is the owner's answer to that contact.
    if (
      direct &&
      !attachments.length &&
      !m.voice &&
      text.trim() &&
      (await answerContact(cfg.id, m.conversation, text.trim(), rowId))
    )
      return "done";
    text = text.trim() || (attachments.length ? "[attached files]" : "[empty message]");
    // "Pará" while the agent works: the turn stops, and the word is kept without starting another.
    if (owner && !attachments.length && asksToStop(text) && working(thread.id)) {
      await call("threads.cancel", { thread: thread.id }, { actor: "human" }, `channel:${rowId}:stop`);
      theirLast(thread.id, cfg.id, m, keepQuiet(thread.id, cfg.id, undefined, text));
      delivery.enqueue({
        channel: cfg.id,
        conversation: m.conversation,
        thread_id: thread.id,
        kind: "notice",
        body: { text: channelTexts(store).stopped },
      });
      return "done";
    }
    if (
      direct &&
      !m.files?.length &&
      (await answerPending(thread.id, text, rowId, { channel: cfg.id, conversation: m.conversation }))
    )
      return "done";
    const sent = await call(
      "threads.send",
      {
        thread: thread.id,
        text,
        mode: owner ? cfg.concurrency : "queue",
        ...(attachments.length ? { attachments } : {}),
      },
      {
        actor: owner ? "human" : "agent",
        channel: {
          id: cfg.id,
          conversation: m.conversation,
          source_message: m.external_id,
          person_id: person.id,
          name: person.name,
          role: owner ? "owner" : "contact",
          ...provenance,
        },
      },
      `channel:${rowId}`,
    );
    theirLast(thread.id, cfg.id, m, sent.message.id);
    return "done";
  }

  /** The owner as a channel call names them: the router then knows the answer came on a channel. */
  function asOwner(at: { channel: string; conversation: string }) {
    const name = store.persons.get(OWNER_ID)?.name ?? "owner";
    return { id: at.channel, conversation: at.conversation, person_id: OWNER_ID, name, role: "owner" as const };
  }

  /** Remembers the other side's last message, so the agent can answer it with a reaction (REACT in manager.ts). */
  function theirLast(threadId: string, channel: string, m: Inbound, messageId: string): void {
    keepMail(threadId, m, messageId);
    const cfg = deps.configs().find((c) => c.id === channel);
    const person = store.persons.byAddress(channel, m.sender.id);
    if (cfg?.type === "email" && cfg.email?.home_notices && person?.role === "contact" && !person.muted)
      void reportMail(cfg, person, m.sender.id, m.text, threadId, messageId, true);
    store.threads.mergeContext(threadId, {
      their_last: { channel, conversation: m.conversation, ref: m.ref ?? m.external_id, message_id: messageId },
    });
  }

  /**
   * A mail's HTML, kept with its message so the app shows the mail as it was sent. Only the chat's message gets it:
   * the agent reads the words, never the markup.
   */
  function keepMail(threadId: string, m: Inbound, messageId: string): void {
    // A mail a person wrote makes a mailbox chat a person's for good: it leaves the marked ones in the list.
    const at = store.threads.get(threadId)?.channel?.id;
    if (!m.mail_handling && deps.configs().find((c) => c.id === at)?.type === "email")
      store.threads.mergeContext(threadId, { mail_people: true, mail_mark: undefined });
    const message = m.html ? store.messages.get(messageId) : undefined;
    if (!m.html || !message) return;
    try {
      const media = saveUpload(deps.home, store, {
        name: "mail.html",
        mime: "text/html",
        bytes: Buffer.from(m.html),
        thread: threadId,
      });
      store.messages.update({ ...message, parts: [...message.parts, partOfMedia(media)] });
    } catch (err) {
      log.warn({ thread: threadId, err: errorMessage(err, 200) }, "mail's formatted copy not kept");
    }
  }

  /** A voice note as words the agent can read (with its caption, if any); says so when it could not be heard. */
  async function heard(m: Inbound, threadId: string, media: MediaRecord): Promise<string> {
    const voice = m.voice;
    if (!voice) return m.text;
    const caption = m.text ? `${m.text}\n` : "";
    if (!deps.services.hasKind("transcription")) return `${caption}[voice note: no transcription engine is set up]`;
    try {
      const { text } = await deps.services.transcribe(
        { bytes: Buffer.from(voice.data, "base64"), mime: voice.mime, thread: threadId, media },
        AbortSignal.timeout(3 * 60_000),
      );
      return `${caption}[voice note] ${text || "(silence)"}`;
    } catch (err) {
      log.warn({ err: errorMessage(err, 200) }, "voice note not transcribed");
      return `${caption}[voice note: it could not be transcribed]`;
    }
  }

  /** A turn of the thread is running, queued or waiting for an answer. */
  function working(threadId: string): boolean {
    return store.runs.list(threadId, 5).some((r) => LIVE.has(r.state));
  }

  /**
   * Each automatic answer to a contact costs a model call: past the account's hourly limit for that contact, or for
   * all of its contacts together, they wait and the owner hears it once.
   */
  function overLimit(cfg: ChannelConfig, personId: string, name: string): boolean {
    const now = deps.now().getTime();
    const limits = cfg.limits ?? CHANNEL_DEFAULTS.limits;
    const times = (recent.get(personId) ?? []).filter((t) => now - t < HOUR_MS);
    const all = (answered.get(cfg.id) ?? []).filter((t) => now - t < HOUR_MS);
    if (limits.per_account_hour > 0 && all.length >= limits.per_account_hour) {
      answered.set(cfg.id, all);
      if (!capped.has(cfg.id)) {
        capped.add(cfg.id);
        deps.tell({ text: channelTexts(store).accountCap(cfg.label) }, { level: "warn", title: cfg.label });
      }
      return true;
    }
    capped.delete(cfg.id);
    times.push(now);
    recent.set(personId, times);
    if (times.length <= limits.per_contact_hour) {
      paused.delete(personId);
      answered.set(cfg.id, [...all, now]);
      return false;
    }
    if (!paused.has(personId)) {
      paused.add(personId);
      const text = channelTexts(store).tooMany(name);
      deps.tell({ text }, { level: "warn", title: name });
    }
    return true;
  }

  /** Each pairing code sent counts against its channel's hourly cap; true when this one would go past it. */
  function codesOver(channel: string): boolean {
    const now = Date.now();
    const times = (codesSent.get(channel) ?? []).filter((t) => now - t < HOUR_MS);
    if (times.length >= CODES_PER_HOUR) return true;
    codesSent.set(channel, [...times, now]);
    return false;
  }

  /** Someone with no address on file, handled as the channel says: a code, a question to the owner, an answer, nothing. */
  async function stranger(cfg: ChannelConfig, m: Inbound, rowId: string): Promise<"done" | "ignored" | "room_waiting"> {
    if (cfg.strangers === "ignore") return "ignored";
    const t = channelTexts(store);
    const name = m.sender.name.slice(0, 80);
    // Asked: kept as a silenced contact the owner has not reviewed. Their words show in their chat, unanswered, and
    // each message is reported to the owner, who can turn on answers.
    if (cfg.strangers === "ask") {
      store.tx(() => {
        const p = store.persons.create({ name, role: "contact", unreviewed: true });
        store.persons.link(p.id, { channel: cfg.id, external_id: m.sender.id, label: name });
      });
      return route(cfg.id, rowId, m);
    }
    if (cfg.strangers === "answer") {
      store.tx(() => {
        const p = store.persons.create({ name, role: "contact" });
        store.persons.link(p.id, { channel: cfg.id, external_id: m.sender.id, label: name });
      });
      // With nobody to answer them, their message says so itself.
      if (answersOthers(store, contactAgentOf(cfg)))
        deps.attention({
          kind: "channel",
          title: name,
          body: t.answering(shown(cfg, name, m.sender.id), cfg.label),
          channel: cfg.id,
        });
      return route(cfg.id, rowId, m);
    }
    const { request, fresh } = store.channels.pairing.request({
      channel: cfg.id,
      external_id: m.sender.id,
      conversation: m.conversation,
      name,
      text: m.text,
    });
    // One request per sender until it expires: writing again sends nothing new.
    if (!fresh) return "ignored";
    const decide = (label: string) => [
      { id: buttonId.pairing(request.code, "contact"), label },
      { id: buttonId.pairing(request.code, "deny"), label: t.ignore },
    ];
    // On the owner's own number the request is only listed: the owner's friends must not get a code from it. A kind
    // that never sends codes (email: anyone can write, and a reply to every stranger is spam) only lists them too, and
    // so does a channel past its hourly cap of codes: no reply goes to forged senders.
    if (deps.ownAccount(cfg.id) || channelKindRules(cfg.type).strangersListed || codesOver(cfg.id)) return "ignored";
    const agent = store.agents.get(contactAgentOf(cfg))?.name ?? "APX";
    delivery.enqueue({
      channel: cfg.id,
      conversation: m.conversation,
      kind: "pairing",
      body: { text: t.pairing(request.name, agent, request.code, cfg.label) },
    });
    deps.tell(
      { text: t.pairingOwner(request.name, cfg.label, request.code), buttons: decide(t.asContact) },
      {
        title: request.name,
        body: t.pairingApp(request.name, cfg.label, request.code),
        ref: pairingRef(request.code),
        channel: cfg.id,
      },
      "pairing",
    );
    return "ignored";
  }

  function ownerThread(cfg: ChannelConfig, conversation: string): Thread {
    const home = store.threads.get(HOME_THREAD_ID);
    if (cfg.owner_thread === "home" && home && answersInHome(store, cfg.agent_id)) return home;
    return (
      store.threads.byConversation(cfg.id, conversation) ??
      store.threads.create({
        kind: "channel",
        title: cfg.label,
        agent_ids: [cfg.agent_id],
        project_id: agentProject(store, cfg.agent_id),
        channel: { id: cfg.id, conversation, person_id: OWNER_ID },
      })
    );
  }

  function contactThread(
    cfg: ChannelConfig,
    conversation: string,
    person: { id: string; name: string; agent_id?: string | undefined },
  ): Thread {
    const agent = contactAnswerer(store, cfg, person);
    return (
      store.threads.byConversation(cfg.id, conversation) ??
      store.threads.create({
        kind: "channel",
        title: person.name,
        agent_ids: [agent],
        project_id: agentProject(store, agent),
        channel: { id: cfg.id, conversation, person_id: person.id },
      })
    );
  }

  const keepQuiet = quietMessage(store);

  /**
   * Someone put an emoji on one of the messages sent on this channel (or took theirs off): shown on it in the app.
   * Never a turn: a reaction needs no answer and costs nothing. Only from someone known, in a one-to-one chat. The
   * owner's 👍/👎 on a routine's or an agent's news rates it.
   */
  function reaction(channel: string, r: InboundReaction): void {
    if (!r.private) return;
    const cfg = deps.configs().find((c) => c.id === channel);
    if (cfg && deps.drops(cfg, r.sender)) return;
    const person = store.persons.byAddress(channel, r.sender.id);
    if (!person || person.role === "blocked") return;
    const sent = store.channels.outbox.byExternal(channel, r.target);
    if (!sent || sent.conversation !== r.conversation) return;
    if (sent.message_id) store.messages.setReaction(sent.message_id, "them", r.emoji);
    const feedback = ratingOf(r.emoji);
    if (person.role === "owner" && sent.body.rate && feedback !== undefined)
      void call("notices.feedback", { id: sent.body.rate, feedback }, { actor: "human" }).catch((err: unknown) =>
        log.warn({ channel, err: errorMessage(err, 200) }, "rating not kept"),
      );
  }

  /**
   * The owner pressed "I'll answer" on a supervised contact's draft: their next words on this chat go to the contact
   * as theirs ("cancelar" sends nothing). A draft replaced meanwhile still takes them, as the owner's direct words.
   */
  async function answerContact(channel: string, conversation: string, words: string, rowId: string): Promise<boolean> {
    const id = deps.suggestions.takeWriting(channel, conversation);
    if (!id) return false;
    const t = channelTexts(store);
    const reply = (text: string) => delivery.enqueue({ channel, conversation, kind: "notice", body: { text } });
    if (/^(cancel|cancelar|cancelá)\W*$/i.test(words.trim())) {
      reply(t.writeCanceled);
      return true;
    }
    const s = store.suggestions.get(id);
    const name = (s && store.persons.get(s.person_id)?.name) || "";
    try {
      if (s?.state === "pending") {
        const r = await call(
          "contacts.suggestions.send",
          { id, text: words, author: "owner" },
          { actor: "human" },
          `channel:${rowId}:suggestion`,
        );
        reply(sentText(name, r.delivery));
      } else if (s) {
        await call(
          "channels.send",
          { thread: s.thread_id, text: words },
          { actor: "human" },
          `channel:${rowId}:direct`,
        );
        reply(t.suggestionSent(name));
      }
    } catch (err) {
      reply(t.buttonFailed(errorMessage(err, 200)));
    }
    return true;
  }

  /** How a send to a contact went, for the owner: sent (or on its way), or why it did not reach them. */
  function sentText(name: string, d: { state: string; error?: string | undefined }): string {
    const t = channelTexts(store);
    return d.state === "failed" ? t.suggestionNotSent(name, d.error ?? "") : t.suggestionSent(name);
  }

  /**
   * The owner's text answers an open question: the one APX sent last in this chat, from whatever thread asked it,
   * else one waiting in the thread the text goes to. An older question is not taken: the text may be about else.
   */
  async function answerPending(
    threadId: string,
    words: string,
    rowId: string,
    to: { channel: string; conversation: string },
  ): Promise<boolean> {
    const last = store.channels.outbox.last(to.channel, to.conversation);
    const asked = last?.kind === "input" && last.state === "sent" ? last.body.input_id : undefined;
    const open = (id: string) => store.inputs.pending().find((i) => i.id === id && i.kind === "question");
    const question =
      (asked ? open(asked) : undefined) ?? store.inputs.pending(threadId).find((i) => i.kind === "question");
    if (!question) return false;
    // Answered on the phone, only Home goes on talking there; another chat keeps its conversation in the app.
    if (store.threads.get(question.thread_id)?.kind === "home") {
      store.threads.mergeContext(question.thread_id, { reply_to: to });
      store.runs.setReplyTo(question.run_id, to);
    }
    deps.answeredHere(question.id, to, "text");
    await call(
      "runs.respond",
      { input: question.id, text: words },
      { actor: "human", channel: asOwner(to) },
      `channel:${rowId}:respond`,
    );
    return true;
  }

  /** A button press. Only the owner's own address decides; the turn it unblocks answers back on this channel. */
  async function action(channel: string, a: InboundAction): Promise<void> {
    if (store.persons.byAddress(channel, a.sender.id)?.role !== "owner") return;
    const t = channelTexts(store);
    const reply = (text: string) =>
      delivery.enqueue({ channel, conversation: a.conversation, kind: "notice", body: { text } });
    // Where the platform cannot vouch for the owner, a press is no proof they made it: what it would decide is decided in the app (DECISIONS.md#d-144).
    if (!ownerActsOn(deps.configs().find((c) => c.id === channel)?.type)) {
      reply(t.inApp);
      return;
    }
    const button = parseButton(a.data);
    if (!button) return;
    // Pressed once, its message stops offering it; ticking an option or sending none keeps the buttons.
    const keeps = button.kind === "toggle" || button.kind === "confirm";
    if (a.ref && !keeps) void deps.setButtons(channel, a.conversation, a.ref, []);
    try {
      if (button.kind === "review") {
        const person = store.persons.get(button.person);
        if (!person) return;
        const answer = button.decision === "answer";
        await call("contacts.set", { id: person.id, name: person.name, muted: !answer }, { actor: "human" });
        reply(answer ? t.willAnswer(person.name) : t.keptQuiet(person.name));
        return;
      }
      if (button.kind === "suggestion") {
        const s = store.suggestions.get(button.id);
        if (s?.state !== "pending") {
          reply(t.suggestionGone);
          return;
        }
        const name = store.persons.get(s.person_id)?.name ?? "";
        if (button.decision === "send") {
          const r = await call("contacts.suggestions.send", { id: s.id }, { actor: "human" });
          reply(sentText(name, r.delivery));
        } else if (button.decision === "write") {
          const w = deps.suggestions.write(s.id, channel, a.conversation);
          reply(t.writeNow(w.name, w.minutes));
        } else {
          await call("contacts.suggestions.discard", { id: s.id }, { actor: "human" });
          reply(t.suggestionDropped(name));
        }
        return;
      }
      if (button.kind === "continue") {
        // The core checks again that the session's last run is the stopped one, so a second press does nothing.
        const { runs } = await call("threads.get", { thread: button.session }, { actor: "human" });
        const latest = runs.toSorted((x, y) => y.started_at.localeCompare(x.started_at))[0];
        if (!latest) return;
        await call(
          "threads.send",
          { thread: button.session, text: t.goOnPrompt, mode: "queue", continue_run: latest.id },
          { actor: "human" },
          `channel:${a.ref ?? latest.id}:go-on`,
        );
        reply(t.wentOn);
        return;
      }
      if (button.kind === "pairing") {
        await call("pairing.respond", { code: button.code, decision: button.decision }, { actor: "human" });
        reply(button.decision === "contact" ? t.approved : t.denied);
        return;
      }
      if (button.kind === "news") {
        await newsButton(channel, a, button);
        return;
      }
      if (button.kind === "car") {
        // The same answer as on the car or the phone; a second press of the same button replays the first.
        const r = await call(
          "car.answer",
          { alert_id: button.alert, action: button.action },
          { actor: "human" },
          `channel:${button.alert}:${button.action}`,
        );
        const lang = store.settings.get("owner_language") === "en" ? "en" : "es";
        const url =
          button.action === "add_stop" ? (r.alert.add_stop_url ?? r.alert.navigate_url) : r.alert.navigate_url;
        reply(chatAnswered(button.action, lang, url, r.next));
        return;
      }
      await inputButton(channel, a, button, reply);
    } catch (err) {
      const msg = errorMessage(err, 200);
      log.warn({ channel, err: msg }, "channel button not handled");
      reply(t.buttonFailed(msg));
    }
  }

  /** A release news action pressed: what it asks goes to the agent in the owner's chat there, as their words. */
  async function newsButton(channel: string, a: InboundAction, button: Extract<Button, { kind: "news" }>) {
    const ask = newsAction(button.entry, button.index);
    const cfg = deps.configs().find((c) => c.id === channel);
    if (!ask || !cfg) return;
    const thread = ownerThread(cfg, a.conversation);
    const name = store.persons.get(OWNER_ID)?.name ?? a.sender.name;
    await call(
      "threads.send",
      { thread: thread.id, text: ask.prompt, mode: cfg.concurrency },
      {
        actor: "human",
        channel: { id: cfg.id, conversation: a.conversation, person_id: OWNER_ID, name, role: "owner" },
      },
    );
  }

  /** A press on a confirmation or question's button: answer it, or tick an option of a multi-choice one. */
  async function inputButton(
    channel: string,
    a: InboundAction,
    button: Extract<Button, { inputId: string }>,
    reply: (text: string) => void,
  ): Promise<void> {
    const t = channelTexts(store);
    const input = store.inputs.get(button.inputId);
    if (input?.state !== "pending") {
      if (a.ref) void deps.setButtons(channel, a.conversation, a.ref, []);
      reply(t.inputGone);
      return;
    }
    if (input.app_only) {
      if (a.ref) void deps.setButtons(channel, a.conversation, a.ref, []);
      reply(t.inApp);
      return;
    }
    const picked = ticked.get(input.id) ?? new Set<number>();
    if (button.kind === "toggle") {
      if (input.options?.[button.index] === undefined) return;
      if (!picked.delete(button.index)) picked.add(button.index);
      if (ticked.size > 200) ticked.clear();
      ticked.set(input.id, picked);
      const shown = inputPresentation({ ...input, input_id: input.id }, t, picked);
      // A channel that cannot change a sent message's buttons gets the question again, ticked.
      if (!(a.ref && (await deps.setButtons(channel, a.conversation, a.ref, shown.buttons))))
        delivery.enqueue({
          channel,
          conversation: a.conversation,
          kind: "input",
          body: { ...shown, input_id: input.id },
        });
      return;
    }
    if (button.kind === "confirm" && !picked.size) {
      reply(t.pickSome);
      return;
    }
    if (button.kind === "confirm" && a.ref) void deps.setButtons(channel, a.conversation, a.ref, []);
    const at = { channel, conversation: a.conversation };
    if (store.threads.get(input.thread_id)?.kind === "home") {
      store.threads.mergeContext(input.thread_id, { reply_to: at });
      store.runs.setReplyTo(input.run_id, at);
    }
    deps.answeredHere(input.id, at, "button");
    if (button.kind === "input") {
      await call(
        "runs.respond",
        { input: input.id, decision: button.answer },
        { actor: "human", channel: asOwner(at) },
      );
      reply(button.answer === "approve" ? t.approved : t.denied);
      return;
    }
    const text =
      button.kind === "skip"
        ? t.skipped
        : button.kind === "confirm"
          ? [...picked]
              .sort((x, y) => x - y)
              .flatMap((i) => input.options?.[i] ?? [])
              .join(", ")
          : input.options?.[button.index];
    if (!text) return;
    await call("runs.respond", { input: input.id, text }, { actor: "human", channel: asOwner(at) });
    ticked.delete(input.id);
    reply(t.answered(text));
  }

  const passiveMail = createPassiveMail({
    store,
    bus: deps.bus,
    home: deps.home,
    configs: deps.configs,
    log,
    thread: (cfg, message, person) =>
      person.role === "owner"
        ? ownerThread(cfg, message.conversation)
        : contactThread(cfg, message.conversation, person),
    keepHtml: keepMail,
    report,
  });

  return {
    receive,
    restoreMail: restoreMail(store, process),
    action,
    reaction,
    /**
     * A request the owner approved after being asked: its first message is handled now, as if it had just arrived from
     * the person it turned out to be.
     */
    approved(req: {
      code: string;
      channel: string;
      external_id: string;
      conversation: string;
      name: string;
      text?: string | undefined;
    }): void {
      if (deps.configs().find((c) => c.id === req.channel)?.strangers !== "ask" || !req.text) return;
      receive(req.channel, {
        external_id: `pairing:${req.code}`,
        conversation: req.conversation,
        sender: { id: req.external_id, name: req.name },
        text: req.text,
        private: true,
      });
    },
    /** Boot: messages stored but not handled before a restart. */
    resume(): void {
      for (const row of store.channels.inbox.pending()) void process(row);
    },
  };
}

/** The tray notice of a pairing request, closed when the owner answers it. */
export const pairingRef = (code: string) => `pairing:${code}`;
