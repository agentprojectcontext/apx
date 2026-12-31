// Channels: the owner's Telegram bots (later WhatsApp…). This module runs their adapters and sends what goes out:
// the answer of a turn started on a channel, confirmations with buttons, and notices to the owner.
// What comes in is handled by inbound.ts, writing to a contact or a room outside a turn by outgoing.ts; sending
// goes through the durable outbox (delivery.ts).
// See DECISIONS.md#d-014

import { type ChannelInfo, type CoreEvent, noticeText, type Part } from "@apx/protocol";
import { answersThem } from "@apx/protocol/unanswered";
import type { Bus } from "../bus.ts";
import { voiceWhileDriving } from "../car/driving.ts";
import { accountHolder, attentionGrants } from "../domain/attention-grants.ts";
import type { AuxAbout } from "../domain/aux-calls.ts";
import type { Presentation } from "../domain/channels.ts";
import { bookingDone, bookingRef, contactBookings } from "../domain/contact-bookings.ts";
import { appOnly, followsOwner, noticePrefs } from "../domain/notices.ts";
import type { NewNotification } from "../domain/notifications.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import { OWNER_ID } from "../domain/persons.ts";
import type { RunRecord } from "../domain/runs.ts";
import { forgetSetup } from "../domain/serving-agents.ts";
import type { Store } from "../domain/store.ts";
import { audienceOf } from "../engine/audience.ts";
import type { RunTimers } from "../engine/engine.ts";
import { inputPartOf } from "../engine/inputs.ts";
import type { Draft } from "../engine/suggest.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import type { InternalCall } from "../rpc/internal.ts";
import { channelSecret } from "../secret-names.ts";
import type { Secrets } from "../secrets.ts";
import { splitSpoken } from "../services/audio.ts";
import type { Services } from "../services/registry.ts";
import { addedUnconnected, dropUnconnected, finished, keptConnected, kindFixed, restartsFor } from "./accounts.ts";
import { agentProject, ownersAgent, roomAnswerer } from "./agent-project.ts";
import { createBlocks } from "./blocks.ts";
import { createChannelMail } from "./channel-mail.ts";
import { createComments, followAccount } from "./comments.ts";
import { createDelivery } from "./delivery.ts";
import { createDiscordHours } from "./discord-hours.ts";
import { guardReply } from "./guard.ts";
import { createHeld } from "./held.ts";
import { createInbound, pairingRef } from "./inbound.ts";
import { createInputCards } from "./input-cards.ts";
import { canPublish, joinedSignIn } from "./instagram-secret.ts";
import { buttonId } from "./notices.ts";
import { createOutgoing } from "./outgoing.ts";
import { createOwnerNotices } from "./owner-notices.ts";
import { createPoster } from "./post.ts";
import { createRecovery } from "./recover.ts";
import { createRooms, quietMentions, roomMentions, roomsReadOnly } from "./rooms.ts";
import { joinSplitContacts } from "./same-person.ts";
import { createSignals } from "./signals.ts";
import { createStickers, type See } from "./stickers.ts";
import { createSuggestions } from "./suggestions.ts";
import { channelTexts } from "./texts.ts";
import {
  type AdapterFactory,
  type ChannelAdapter,
  type ChannelConfig,
  ChannelRefused,
  contactAgentOf,
  type HookRequest,
  type HookResponse,
  type ServerRoom,
} from "./types.ts";
import { createUnanswered } from "./unanswered.ts";

const TYPING_EVERY_MS = 4500;
/** Longer than this, what came before the first tool is part of the answer, not an "on it" line. */
const ACK_MAX = 300;

type Live = {
  config: ChannelConfig;
  adapter: ChannelAdapter;
  ac: AbortController;
  /** The next start after a failure that may pass (the network); cleared when the channel stops. */
  retry?: ReturnType<typeof setTimeout>;
  status: ChannelInfo["status"];
  error?: string | undefined;
  account?: string | undefined;
  /** The name the app gives the account (a WhatsApp profile, a bot's name). */
  name?: string | undefined;
  /** A QR to link the account, while one is waiting to be scanned. */
  qr?: string | undefined;
};

const tokenName = channelSecret;
const MASKED: ReadonlySet<string> = new Set(["email", "googlechat", "teams", "instagram"]);
const RETRY_MS = [10_000, 30_000, 60_000, 120_000, 300_000];

export function createChannels(deps: {
  store: Store;
  home: string;
  secrets: Secrets;
  bus: Bus;
  log: Log;
  factories: Record<string, AdapterFactory>;
  /** The router, as a client: channel messages enter through the same door as everyone's. */
  call: InternalCall;
  /** Transcription of voice notes, voice notes for answers, and the bytes of what is sent. */
  services: Services;
  /** Notices for the app's attention tray. */
  attention: (n: NewNotification) => void;
  /** Waits before starting again a channel that failed to start; the last one repeats. */
  retryMs?: readonly number[];
  /** A cheap model's one-shot answer: whether an uncalled message in a "useful" room deserves an answer. */
  judge?: (system: string, user: string, about: AuxAbout) => Promise<string | undefined>;
  /** A model that reads images naming what a picture shows (a sticker's meaning); none: stickers stay unnamed. */
  see?: See;
  /** How long a room waits for one person's quick messages to settle (tests shorten it). */
  roomBurstMs?: number;
  /** The clock rooms wait on: the burst and each person's pause (tests move it). */
  roomTimers?: RunTimers;
  /** The reply a supervised contact would get, drafted with the agent's model and not sent. */
  draft?: (threadId: string, agentId: string, signal?: AbortSignal, comment?: string) => Promise<Draft>;
  /** Turns waiting where only the owner is answered now never begin: asked when an account changes. */
  dropUnanswered?: () => void;
  /** How long a supervised contact's quick messages may keep coming before one draft answers them (tests shorten it). */
  suggestBurstMs?: number;
  /** The clock that wait runs on (tests move it). */
  suggestTimers?: RunTimers;
  /** The time attention hours are read against (tests move it). */
  now?: () => Date;
  /** When a question waiting in the app follows the owner to their channel (tests move it). */
  followUpTimers?: RunTimers;
  /** The public address webhooks reach (`<base>`, without `/hooks/…`), while the owner has one on. */
  hookBase?: () => string | undefined;
}) {
  const retryMs = deps.retryMs ?? RETRY_MS;
  const clock = deps.now ?? (() => new Date());
  const { store, secrets, log } = deps;
  const live = new Map<string, Live>();
  const typing = new Map<string, ReturnType<typeof setInterval>>();
  /** Runs whose "on it" line already went out: the words written before their first tool call. */
  const acked = new Map<string, string>();
  const announced = new Set<string>();
  const escalations = new Map<string, () => void>();
  const realTimers: RunTimers = {
    now: () => Date.now(),
    after(ms, callback) {
      const timer = setTimeout(callback, ms);
      timer.unref();
      return () => clearTimeout(timer);
    },
  };
  const followUpTimers = deps.followUpTimers ?? realTimers;
  let unsubscribe: () => void = () => {};
  /** Settings changes of one channel apply one after another (two quick saves never leave two pollers). */
  const changing = new Map<string, Promise<unknown>>();
  let stopped = false;

  // What a kind of channel fixes (email: its own chat, one mail after another) wins over what was saved.
  const configs = (): ChannelConfig[] => store.settings.read("channels").map(kindFixed);

  const blocks = createBlocks({ store, log, call: deps.call, configs, pairingRef });

  /**
   * Open chats follow a change of who answers them: the owner's own chats, and its contacts' and rooms' (not those of a
   * contact the owner gave an agent of their own).
   */
  const moveAnswerers = (id: string, before: ChannelConfig, after: Omit<ChannelConfig, "id">) => {
    const moves: Array<[boolean, string, string]> = [
      [true, ownersAgent(store, before.agent_id), ownersAgent(store, after.agent_id)],
      [false, contactAgentOf(before), contactAgentOf(after)],
    ];
    const except = new Set(
      store.persons.list().flatMap((p) => (p.agent_id && store.agents.get(p.agent_id) ? [p.id] : [])),
    );
    // A room with an agent of its own, before or after, is handed below; the others follow the account.
    const ownRoom = (r: { agent_id?: string | undefined } | undefined) =>
      Boolean(r?.agent_id && store.agents.get(r.agent_id));
    const beforeRooms = new Map((before.rooms?.rooms ?? []).map((r) => [r.id, r]));
    const handed = (after.rooms?.rooms ?? []).filter((r) => ownRoom(r) || ownRoom(beforeRooms.get(r.id)));
    const exceptRooms = new Set(handed.map((r) => r.id));
    for (const [owners, from, to] of moves)
      if (from !== to)
        store.threads.moveAnswerer({
          channel: id,
          owner: OWNER_ID,
          owners,
          from,
          to,
          project: agentProject(store, to),
          except,
          exceptRooms,
          fromProject: agentProject(store, from),
        });
    for (const room of handed) {
      const to = roomAnswerer(store, after, room);
      const thread = store.threads.byConversation(id, room.id);
      if (thread && thread.agent_ids[0] !== to) store.threads.handTo(thread, to, agentProject(store, to));
    }
  };

  const delivery = createDelivery({
    store,
    log,
    target: (id) => {
      const l = live.get(id);
      return l ? { adapter: l.adapter, running: l.status === "running" } : undefined;
    },
    configured: (id) => configs().some((c) => c.id === id),
    media: (id) => deps.services.read(id),
    failed: (o) => notices.ownerFallback(o),
    authorizeRoomHours: (o, adapter) => discordHours.authorize(o, adapter),
  });

  const notices = createOwnerNotices({
    store,
    live: () => live.values(),
    configs,
    delivery: () => delivery,
    attention: deps.attention,
  });
  const { notifyOwner, tell, shownOn, cardFor } = notices;

  const discordHours = createDiscordHours({
    store,
    log,
    delivery,
    now: clock,
    config: (id) => configs().find((c) => c.id === id),
    running: (id) => {
      const l = live.get(id);
      return l?.status === "running" ? l.adapter : undefined;
    },
  });
  const rooms = createRooms({
    captureClosed: discordHours.capture,
    blocked: blocks.blocked,
    store,
    log,
    call: deps.call,
    tell,
    judge: deps.judge,
    ...(deps.roomBurstMs !== undefined ? { burstMs: deps.roomBurstMs } : {}),
    ...(deps.roomTimers ? { timers: deps.roomTimers } : { now: () => clock().getTime() }),
  });
  const poster = createPoster(store, delivery);
  const outgoing = createOutgoing({
    store,
    configs,
    live: (id) => live.get(id),
    delivery,
    poster,
    rooms,
    services: deps.services,
    blocks,
  });
  const suggestions = createSuggestions({
    store,
    log,
    tell,
    draft: deps.draft,
    post: poster.post,
    sendAsOwner: outgoing.sendAsOwner,
    silenced: blocks.silenced,
    burstMs: deps.suggestBurstMs,
    timers: deps.suggestTimers ?? realTimers,
  });
  const held = createHeld({ store, configs, suggestions, now: clock });
  const unanswered = createUnanswered({ store, tell, silenced: blocks.silenced });
  const cards = createInputCards({
    store,
    log,
    running: (id) => {
      const l = live.get(id);
      return l?.status === "running" ? l.adapter : undefined;
    },
  });
  const stickers = createStickers({ store, home: deps.home, log, see: deps.see, attention: notices.attention });
  const signals = createSignals({
    store,
    log,
    live: (id) => live.get(id),
    attention: notices.attention,
    delivery,
    stickers,
  });
  const comments = createComments({
    store,
    call: deps.call,
    tell,
    suggestions,
    post: async (id, post) => live.get(id)?.adapter.post?.(post),
    publishes: (id) => canPublish(secrets.resolve(`secret://${tokenName(id)}`)),
    now: clock,
  });
  const inbound = createInbound({
    store,
    bus: deps.bus,
    home: deps.home,
    log,
    call: deps.call,
    services: deps.services,
    delivery,
    configs,
    drops: blocks.drops,
    tell,
    attention: notices.attention,
    ownAccount: (id) => Boolean(live.get(id)?.adapter.caps.ownAccount),
    rooms,
    comments,
    suggestions,
    stickers,
    answeredHere: cards.answeredHere,
    held,
    judge: deps.judge,
    now: clock,
    setButtons: async (id, conversation, ref, buttons) => {
      const l = live.get(id);
      if (l?.status !== "running" || !l.adapter.setButtons) return false;
      return l.adapter.setButtons(conversation, ref, buttons).then(
        () => true,
        () => false,
      );
    },
  });
  const recovery = createRecovery({
    store,
    home: deps.home,
    log,
    target: (id) => {
      const l = live.get(id);
      return l ? { adapter: l.adapter, label: l.config.label, running: l.status === "running" } : undefined;
    },
  });

  /** A confirmation nobody answered in the app after a while also goes to the owner's channel. */
  function followUp(part: Extract<Part, { type: "input" }>, threadId: string, waited = 0): void {
    const after = noticePrefs(store).inputs_after_s;
    if (!after || escalations.has(part.input_id)) return;
    const cancel = followUpTimers.after(Math.max(0, after * 1000 - waited), () => {
      escalations.delete(part.input_id);
      const input = store.inputs.get(part.input_id);
      if (stopped || !input || store.inputs.status(input) !== "pending" || announced.has(part.input_id)) return;
      if (notifyOwner(cardFor(part), "input", threadId)) announced.add(part.input_id);
    });
    escalations.set(part.input_id, cancel);
  }

  /**
   * After a restart: a question asked in the app that still waits follows the owner when its time comes (at once if it
   * already came), unless it already went out on a channel.
   */
  function resumeFollowUps(): void {
    for (const input of store.inputs.pending()) {
      if (announced.has(input.id)) continue;
      if (store.channels.outbox.hasInput(input.id)) {
        announced.add(input.id);
        continue;
      }
      const thread = store.threads.get(input.thread_id);
      if (!thread) continue;
      const owner = audienceOf(store, thread).kind === "owner";
      if (owner && input.run_id && replyTo(input.run_id, true)) continue;
      followUp(inputPartOf(input), input.thread_id, followUpTimers.now() - Date.parse(input.created_at));
    }
  }

  // ── replies, confirmations, typing ────────────────────────────────────
  /** Where a run's channel traffic goes: an answer only from a chat that speaks there; a question or an OK always. */
  const replyTo = (runId: string, action = false) => {
    const run = store.runs.get(runId);
    if (!run || (!action && !speaksOnChannel(run.thread_id))) return undefined;
    // With no chat app for notices, what the owner did not ask stays in the app (DECISIONS.md#d-161, #d-163).
    if (unaskedInAppOnly(run)) return undefined;
    if (run.input && "reply_to" in run.input) return run.input.reply_to ?? undefined;
    const origin = run.input?.origin;
    if (origin?.kind === "channel") return { channel: origin.channel, conversation: origin.conversation };
    return store.threads.context(run.thread_id).reply_to;
  };

  function unaskedInAppOnly(run: RunRecord): boolean {
    const thread = store.threads.get(run.thread_id);
    if (!thread || audienceOf(store, thread).kind !== "owner") return false;
    return appOnly(noticePrefs(store)) && !followsOwner(run.input?.origin);
  }

  /**
   * Whose answers go out on a channel: a contact's chat, and among the owner's chats only Home, the super-agent's, or
   * the owner's own chat for that channel when they asked for one there. Other chats reach the owner's phone only with
   * what needs them (a question, an OK), never their whole conversation (DECISIONS.md#d-129).
   */
  function speaksOnChannel(threadId: string): boolean {
    const thread = store.threads.get(threadId);
    if (!thread) return false;
    if (thread.kind === "home" || audienceOf(store, thread).kind !== "owner") return true;
    return thread.kind === "channel" && thread.channel?.person_id === OWNER_ID;
  }

  /**
   * A run ended: its answer returns to its own destination, even if another message changed the thread's channel.
   */
  function afterRun(run: RunRecord): void {
    stopTyping(run.id);
    passedOn(run);
    void reply(run).catch((err) => log.warn({ run: run.id, err: errorMessage(err, 200) }, "channel reply not sent"));
  }

  /** What a contact left for the owner in this turn (a request, an appointment, a message) reaches them now. */
  function passedOn(run: RunRecord): void {
    const thread = store.threads.get(run.thread_id);
    const audience = thread ? audienceOf(store, thread) : undefined;
    if (!thread || audience?.kind !== "contact" || audience.room || blocks.silenced(thread)) return;
    const texts = channelTexts(store);
    const tz = ownerTimeZone(store);
    for (const s of store.runs.steps(run.id)) {
      const booked = bookingDone(s);
      if (booked) {
        const b = contactBookings(store)
          .list(new Date(0), { past: true })
          .filter((x) => x.thread_id === run.thread_id && x.state === (booked === "booked" ? "booked" : "canceled"))
          .sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
        if (!b) continue;
        const when = texts.bookingWhen(new Date(b.start), tz);
        const text =
          booked === "booked" ? texts.booked(audience.name, when) : texts.bookingCanceledByContact(audience.name, when);
        // The tray's notice carries the booking, so it can be canceled from there.
        const ref = booked === "booked" ? bookingRef(b.id) : undefined;
        tell({ text }, { title: audience.name, body: text, thread_id: run.thread_id, ...(ref ? { ref } : {}) });
        continue;
      }
      if (s.tool !== "pass_request" || s.state !== "ok" || !/^(passed on|updated)/.test(s.result ?? "")) continue;
      const rest = [s.args.when, s.args.details].filter((v) => typeof v === "string" && v).join("\n");
      const text = texts.passedOn(audience.name, String(s.args.kind), String(s.args.summary ?? ""), rest);
      tell({ text: text.slice(0, 1500) }, { title: audience.name, body: text.slice(0, 300), thread_id: run.thread_id });
    }
  }

  function roomHoursReply(run: RunRecord | undefined): Pick<Presentation, "room_hours"> {
    const origin = run?.input?.origin;
    return origin?.kind === "channel" ? discordHours.reply(origin.channel, origin.source_message) : {};
  }

  async function reply(run: RunRecord): Promise<void> {
    const ack = acked.get(run.id);
    acked.delete(run.id);
    const to = replyTo(run.id);
    const chat = store.threads.get(run.thread_id);
    // They were blocked while it was being written: it goes nowhere.
    if ((chat && blocks.silenced(chat)) || blocks.askerBlocked(run.input?.origin)) return;
    const checkRoom = roomHoursReply(run);
    const msg = run.message_id ? store.messages.get(run.message_id) : undefined;
    let out = (msg?.parts ?? [])
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("\n")
      .trim();
    // The "on it" line already went out on its own (an engine may keep it in front of the answer, or replace it).
    if (ack && out.startsWith(ack)) out = out.slice(ack.length).trim();
    if (run.trigger !== "surface" && (await signals.handle(run, out, checkRoom.room_hours ? undefined : to))) return;
    // A stopped turn's half-written answer is not news: the owner stopped it.
    if (!to || run.trigger === "surface" || run.state === "canceled") return;
    const thread = store.threads.get(run.thread_id);
    const audience = thread ? audienceOf(store, thread) : undefined;
    const why = (run.error ?? "").replace(/^Could not finish: /, "").slice(0, 200);
    const room = audience?.kind === "contact" ? audience.room : undefined;
    // A group on the owner's own phone the agent may not speak in: its answer stays in the app. See DECISIONS.md#d-216
    const cfg = configs().find((c) => c.id === to.channel);
    if (room && cfg && roomsReadOnly(cfg)) return;
    const onComment = audience?.kind === "contact" && Boolean(audience.comments);
    // Everyone reads a reply to a comment: half an answer or an apology for a failure is never published.
    if (onComment && audience?.kind === "contact" && run.state !== "completed") {
      if (run.state === "failed") unanswered.failed(run, { name: audience.name });
      return;
    }
    if (!out && run.state === "failed") {
      // A contact never sees what went wrong inside APX, a public room not even that something did; the owner does.
      if (audience?.kind === "contact") {
        const heard = unanswered.failed(run, room ? { room: `#${room.name}` } : { name: audience.name });
        if (room || heard) return;
        out = channelTexts(store).contactFailed;
      } else {
        const reason = unanswered.reason(run);
        out = reason ? channelTexts(store).couldNot(reason) : channelTexts(store).failed(why);
      }
    } else if (run.state === "completed" && audience?.kind === "contact") unanswered.settled(run.thread_id);
    // What the agent attached (send_file, make_image) goes with the answer; a file left behind is a promise broken.
    const attached = (msg?.parts ?? []).flatMap((p): NonNullable<Presentation["media"]> => {
      if (p.type === "image" && p.media_id) return [{ id: p.media_id, kind: "image", mime: p.mime ?? "image/png" }];
      if (p.type === "file") return [{ id: p.media_id, kind: "file", mime: p.mime, name: p.name }];
      return [];
    });
    if (!out && !attached.length) return;
    if (audience?.kind === "contact") out = guardReply(out);
    if (onComment) {
      const words = thread && cfg ? comments.toPublish(cfg, thread, to.message, out) : undefined;
      if (words)
        delivery.enqueue({
          channel: to.channel,
          conversation: to.conversation,
          thread_id: run.thread_id,
          ...(msg ? { message_id: msg.id } : {}),
          kind: "reply",
          body: { text: words, ...(to.message ? { reply_to: to.message } : {}) },
        });
      return;
    }
    let mentions: Pick<Presentation, "mentions"> = {};
    if (room) {
      out = quietMentions(out);
      // Only a turn the owner started pings the room's people: a member cannot make the bot ping others.
      const o = run.input?.origin;
      if (o?.kind === "user" || (o?.kind === "channel" && o.role === "owner")) {
        const named = roomMentions(out, store.channels.inbox.people(to.channel, to.conversation));
        out = named.text;
        if (named.mentions.length) mentions = { mentions: named.mentions };
      }
    }
    const replyRef = room && to.message ? { reply_to: to.message } : {};
    const send = (body: Presentation) =>
      delivery.enqueue({
        channel: to.channel,
        conversation: to.conversation,
        thread_id: run.thread_id,
        ...(msg ? { message_id: msg.id } : {}),
        kind: "reply",
        body: { ...body, ...checkRoom },
      });
    const voice =
      out && run.state === "completed" && !checkRoom.room_hours ? await voiceFor(run.thread_id, out) : undefined;
    if (!voice) {
      send({ text: out, media: attached, ...replyRef, ...mentions });
      return;
    }
    // A voice note with its transcript (only what it says), then the rest of the answer as its own message.
    send({ text: voice.spoken, media: [voice.media], mediaFirst: true, ...replyRef, ...mentions });
    if (voice.rest || attached.length) send({ text: voice.rest, media: attached });
  }

  /** When the chat asked for spoken answers: the first part as a voice note (shown in the app too), and the rest. */
  async function voiceFor(threadId: string, text: string) {
    const spokenChat =
      store.threads.context(threadId).voice_replies ||
      (store.threads.get(threadId)?.kind === "home" && voiceWhileDriving(store));
    if (!spokenChat || !deps.services.hasKind("speech")) return undefined;
    const { spoken, rest } = splitSpoken(text);
    if (!spoken) return undefined;
    try {
      const m = await deps.services.voiceNote(spoken, threadId, AbortSignal.timeout(90_000));
      return { media: { id: m.id, kind: "audio" as const, mime: m.mime }, spoken, rest };
    } catch (err) {
      log.warn({ thread: threadId, err: errorMessage(err, 200) }, "no voice note; the answer goes as text");
      return undefined;
    }
  }

  function stopTyping(runId: string): void {
    clearInterval(typing.get(runId));
    typing.delete(runId);
  }

  /**
   * The agent reached its first tool: what it wrote before it ("on it", in its words) goes to the owner at once, so a
   * long turn does not leave them waiting in silence. Only for the owner, and once per run.
   */
  function onTool(threadId: string, messageId: string): void {
    const msg = store.messages.get(messageId);
    const runId = msg?.run_id;
    if (!runId || acked.has(runId) || msg.author.kind !== "agent") return;
    const to = replyTo(runId);
    if (!to) return;
    const thread = store.threads.get(threadId);
    if (!thread || audienceOf(store, thread).kind !== "owner") return;
    const first = msg.parts.findIndex((p) => p.type === "tool");
    const said = msg.parts
      .slice(0, Math.max(0, first))
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("\n")
      .trim();
    if (!said || said.length > ACK_MAX) return;
    acked.set(runId, said);
    delivery.enqueue({
      channel: to.channel,
      conversation: to.conversation,
      thread_id: threadId,
      message_id: messageId,
      kind: "reply",
      body: { text: said },
    });
  }

  function startTyping(runId: string): void {
    if (roomHoursReply(store.runs.get(runId)).room_hours) return;
    const to = replyTo(runId);
    const l = to ? live.get(to.channel) : undefined;
    if (!to || !l?.adapter.caps.typing || !l.adapter.typing || typing.has(runId)) return;
    const ping = () => void l.adapter.typing?.(to.conversation).catch(() => {});
    ping();
    const iv = setInterval(ping, TYPING_EVERY_MS);
    iv.unref?.();
    typing.set(runId, iv);
  }

  function onInput(part: Extract<Part, { type: "input" }>, threadId: string): void {
    if (announced.has(part.input_id)) return;
    const thread = store.threads.get(threadId);
    if (!thread) return;
    // Asked in someone else's chat: the card is the owner's, so it follows them and never goes out there.
    if (audienceOf(store, thread).kind !== "owner") {
      followUp(part, threadId);
      return;
    }
    const runId = store.inputs.get(part.input_id)?.run_id;
    const to = runId ? replyTo(runId, true) : undefined;
    // Asked from the app: it waits there first, then follows the owner.
    if (!to) {
      followUp(part, threadId);
      return;
    }
    announced.add(part.input_id);
    delivery.enqueue({
      channel: to.channel,
      conversation: to.conversation,
      thread_id: threadId,
      kind: "input",
      body: shownOn(to.channel, cardFor(part)),
    });
  }

  function onEvent(e: CoreEvent): void {
    if (e.type === "run.updated") {
      if (e.run.state === "working" && e.run.trigger !== "surface") startTyping(e.run.id);
      else if (e.run.state !== "working") stopTyping(e.run.id);
    } else if (e.type === "message.part" && e.part.type === "tool") {
      onTool(e.thread_id, e.message_id);
    } else if (e.type === "message.part" && e.part.type === "input") {
      if (e.part.state === "pending") onInput(e.part, e.thread_id);
      else cards.settled(e.part.input_id, e.part.state);
    } else if (e.type === "message.updated") {
      // An answer with no turn listening rewrites the whole message.
      for (const p of e.message.parts) if (p.type === "input") cards.settled(p.input_id, p.state);
    } else if (e.type === "message.created" && answersThem(e.message)) {
      unanswered.settled(e.message.thread_id);
    } else if (e.type === "message.created" && e.message.author.kind === "system") {
      // A pause at the owner's own limit is told in the app only (engine/attention.ts), never on a channel.
      // A delegate APX keeps going on with is no news for the owner's phone: only a stop or a report is (DECISIONS.md#d-116).
      const limit = e.message.parts.find(
        (p) => p.type === "notice" && p.code === "delegation.limit" && !String(p.vars?.variant).startsWith("continued"),
      );
      if (limit?.type === "notice") limitReached(e.message.thread_id, limit);
    }
  }

  /**
   * A delegated run hit a limit: the owner hears it on the channel their chat lives on (else wherever notices go),
   * never in a contact's chat.
   */
  function limitReached(threadId: string, notice: Extract<Part, { type: "notice" }>): void {
    const text = noticeText(notice, store.settings.get("owner_language") === "en" ? "en" : "es");
    // Stopped because it looked stuck: Continue right under the words, so the owner need not write it.
    const session = notice.vars?.subthread;
    const buttons =
      String(notice.vars?.variant).startsWith("stopped") && typeof session === "string"
        ? [{ id: buttonId.goOn(session), label: channelTexts(store).goOn }]
        : undefined;
    notices.notifyOnChat({ text, ...(buttons ? { buttons } : {}) }, threadId, (channel: string) => live.has(channel));
  }

  // ── lifecycle ─────────────────────────────────────────────────────────
  async function startOne(config: ChannelConfig, attempt = 0): Promise<void> {
    const factory = deps.factories[config.type];
    if (!factory || !config.enabled || stopped) return;
    const ac = new AbortController();
    const adapter = factory(config, secrets.resolve(`secret://${tokenName(config.id)}`));
    const l: Live = { config, adapter, ac, status: "starting" };
    live.set(config.id, l);
    // Up: a new account is kept from now on, and contacts split across its addresses are joined.
    const up = () => {
      keptConnected(store, config.id);
      void joinSplitContacts(store, config.id, adapter, log);
    };
    try {
      const r = await adapter.start({
        blocked: (who) => blocks.drops(config, who),
        receive: (m) => inbound.receive(config.id, m),
        action: (a) =>
          void inbound
            .action(config.id, a)
            .catch((err) => log.warn({ channel: config.id, err: errorMessage(err, 200) }, "button press not handled")),
        reaction: (r) => inbound.reaction(config.id, r),
        log,
        status: (s, error) => {
          l.status = s;
          l.error = error;
          if (s === "running") {
            delivery.kick();
            up();
          }
        },
        qr: (code) => {
          l.qr = code;
        },
        receipt: (externalId, state) => delivery.receipt(config.id, externalId, state),
        room: (g) => sawGroup(config.id, g),
        identified: ({ account, owner, name }) => {
          l.account = account;
          if (name) l.name = name;
          if (!owner) return;
          // The owner's own phone: whoever writes from it is the owner. A line of its own is nobody: the owner is
          // the phone they write to it from.
          const holder = store.persons.byAddress(config.id, owner);
          if (config.self_owner && holder?.role !== "owner") {
            store.persons.owner();
            store.persons.link(OWNER_ID, { channel: config.id, external_id: owner, label: config.label });
          } else if (!config.self_owner && holder?.role === "owner") {
            const a = holder.addresses.find((x) => x.channel === config.id && x.external_id === owner);
            if (a) store.persons.unlink(a.id);
          }
        },
        hookUrl: () => {
          const base = deps.hookBase?.();
          return base ? `${base}/hooks/${config.id}` : undefined;
        },
        signal: ac.signal,
      });
      if (r.account) l.account = r.account;
      if (r.name) l.name = r.name;
      if (l.status === "starting" && !r.waiting) {
        l.status = "running";
        up();
      }
      delivery.kick();
    } catch (err) {
      l.status = "error";
      l.error = errorMessage(err, 300);
      log.warn({ channel: config.id, err: l.error }, "channel did not start");
      if (err instanceof ChannelRefused || ac.signal.aborted || stopped) return;
      // Most likely the network: try again, waiting longer each time.
      const wait = retryMs[Math.min(attempt, retryMs.length - 1)] ?? 300_000;
      l.retry = setTimeout(() => {
        if (live.get(config.id) !== l || stopped) return;
        serially(config.id, async () => {
          if (live.get(config.id) !== l) return;
          await stopOne(config.id);
          await startOne(config, attempt + 1);
        }).catch((err) => log.warn({ channel: config.id, err: errorMessage(err, 200) }, "channel did not restart"));
      }, wait);
      l.retry.unref?.();
    }
  }

  async function stopOne(id: string): Promise<void> {
    const l = live.get(id);
    if (!l) return;
    clearTimeout(l.retry);
    l.ac.abort();
    await l.adapter.stop().catch(() => {});
    if (live.get(id) === l) live.delete(id);
  }

  /** A removed channel's sign-in, groups and saved session go with it. */
  async function forget(id: string, before: ChannelConfig | undefined, running?: ChannelAdapter): Promise<void> {
    secrets.set(tokenName(id), null);
    store.settings.set(groupsKey(id), "[]");
    // Disabled channels have no live adapter, but their persisted session still needs removing.
    const adapter = running ?? (before ? deps.factories[before.type]?.(before, undefined) : undefined);
    await adapter?.forget?.().catch(() => {});
  }

  /** Applies one channel's new settings after any change already in progress for it. */
  function serially(id: string, work: () => Promise<void>): Promise<void> {
    const next = (changing.get(id) ?? Promise.resolve()).then(work, work);
    changing.set(id, next);
    // The caller gets the failure from `next`; this cleanup chain must not raise it a second time, unhandled.
    next
      .finally(() => {
        if (changing.get(id) === next) changing.delete(id);
      })
      .catch(() => {});
    return next;
  }

  /** "123456789:••••wxyz": enough to tell which bot's token is stored, never enough to use it. */
  const hintOf = (token: string) => {
    const colon = token.indexOf(":");
    return `${colon > 0 ? token.slice(0, colon + 1) : ""}••••${token.slice(-4)}`;
  };

  function info(): ChannelInfo[] {
    return configs().map((c) => {
      const l = live.get(c.id);
      const token = secrets.resolve(`secret://${tokenName(c.id)}`);
      return {
        ...c,
        token_set: token !== undefined,
        // A mailbox's password, a Google key (JSON, cut anywhere) and a Teams secret show none of their characters.
        ...(token ? { token_hint: MASKED.has(c.type) ? "••••••••" : hintOf(token) } : {}),
        ...(c.type === "instagram" ? { publishes: canPublish(token) } : {}),
        status: l?.status ?? "off",
        ...(l?.error ? { error: l.error } : {}),
        ...(l?.account ? { account: l.account } : {}),
        ...(l?.name && l.name !== l.account ? { account_name: l.name } : {}),
        ...(l?.qr ? { qr: l.qr } : {}),
      };
    });
  }

  /** The groups a channel's bot reported being in (Telegram cannot list them), newest first. */
  const groupsKey = (id: string) => `channel_groups:${id}`;
  function seenGroups(id: string): Array<{ id: string; name: string }> {
    try {
      const v = JSON.parse(store.settings.get(groupsKey(id)) ?? "[]") as unknown;
      return Array.isArray(v) ? (v as Array<{ id: string; name: string }>) : [];
    } catch {
      return [];
    }
  }
  function sawGroup(id: string, g: { id: string; name: string; left?: boolean }): void {
    const known = seenGroups(id);
    const name =
      g.name
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .trim()
        .slice(0, 80) || g.id;
    if (!g.left && known[0]?.id === g.id && known[0].name === name) return;
    const rest = known.filter((x) => x.id !== g.id);
    store.settings.set(groupsKey(id), JSON.stringify(g.left ? rest : [{ id: g.id, name }, ...rest].slice(0, 100)));
  }

  /** The rooms of a running channel's servers (or the groups its bot reported), to pick from. */
  async function serverRooms(id: string): Promise<ServerRoom[]> {
    const l = live.get(id);
    if (!l?.adapter.rooms) return seenGroups(id).map((g) => ({ ...g, server: "", writable: true }));
    if (l.status !== "running") throw new Error(`${l.config.label} is not running`);
    return l.adapter.rooms();
  }

  /** A request to a channel's public address: its running adapter answers it; anything else is not found. */
  async function webhook(id: string, req: HookRequest, signal?: AbortSignal): Promise<HookResponse> {
    const l = live.get(id);
    if (!l?.adapter.webhook) return { status: 404 };
    if (signal?.aborted) return { status: 503 };
    return l.adapter.webhook(req, signal);
  }

  const mail = createChannelMail(live, (id) => (message) => inbound.restoreMail(id, message));

  return {
    info,
    serverRooms,
    webhook,
    ...mail,
    ...outgoing,
    notifyOwner,
    blocks,
    approved: inbound.approved,
    afterRun,
    recover: recovery.recover,
    answerAgain: unanswered.again,
    /** Each tick of the office clock: contacts' chats whose channel's hours began are answered (held.ts). */
    openHeld(admit: Parameters<typeof held.open>[0]): number {
      void discordHours.tick(rooms.reopen);
      return held.open(admit);
    },
    /** A supervised contact's drafts: the owner sends one (as is or edited) or drops it. */
    suggestions: { send: suggestions.send, discard: suggestions.discard },
    /** A new account, kept only once it connects (see `start`). */
    async add(id: string, config: Omit<ChannelConfig, "id">, token?: string): Promise<ChannelInfo[]> {
      addedUnconnected(store, id);
      return this.set(id, config, token);
    },
    /** Adds, changes or removes a channel and (re)starts it. */
    async set(id: string, config: Omit<ChannelConfig, "id"> | null, token?: string): Promise<ChannelInfo[]> {
      return this.change(id, () => config, token);
    },
    /** The same, from how the account stands when its turn comes: a save waiting before this one is not undone. */
    async change(
      id: string,
      make: (now: ChannelConfig | undefined) => Omit<ChannelConfig, "id"> | null,
      token?: string,
    ): Promise<ChannelInfo[]> {
      await serially(id, async () => {
        const before = configs().find((c) => c.id === id);
        const config = make(before);
        if (token)
          secrets.set(
            tokenName(id),
            config?.type === "instagram" ? joinedSignIn(secrets.resolve(`secret://${tokenName(id)}`), token) : token,
          );
        const rest = configs().filter((c) => c.id !== id);
        store.tx(() => {
          store.settings.write("channels", config ? [...rest, kindFixed({ ...config, id })] : rest);
          if (
            before?.type === "discord" &&
            (!config?.enabled ||
              !config.hours?.discord_reopen ||
              config.owner_only ||
              config.rooms?.owner_only ||
              config.rooms?.off)
          )
            store.channels.inbox.roomCancel(id);
          if (before && config) moveAnswerers(id, before, config);
          if (before && config?.type === "instagram") followAccount(store, id, before.rooms, config.rooms);
          if (!config) {
            finished(store, id);
            attentionGrants(store).forget(accountHolder(id));
            forgetSetup(store, id);
          }
        });
        suggestions.dropClosed();
        held.dropClosed();
        deps.dropUnanswered?.();
        // Who answers, where the owner's words go, overlapping messages and strangers are read per message: the
        // connection stays up (a WhatsApp restart is seconds of "connecting"). It restarts only for what it runs
        // with, or to try again when it is down.
        const l = live.get(id);
        if (config && before && l && !token && l.status !== "error" && !restartsFor(before, config)) {
          l.config = { ...config, id };
          return;
        }
        if (!config) await forget(id, before, l?.adapter);
        await stopOne(id);
        const next = configs().find((c) => c.id === id);
        if (next) await startOne(next);
      });
      return info();
    },
    /** Boot: sends cut by a restart become "uncertain", messages not handled yet are handled, channels start. */
    async start(): Promise<void> {
      stopped = false;
      // Each phase on its own: one record it cannot read must never keep the core from starting.
      const phase = async (name: string, fn: () => unknown) => {
        try {
          await fn();
        } catch (err) {
          log.error({ err: errorMessage(err, 300) }, `channels at boot: ${name} failed; carrying on`);
        }
      };
      await phase("marking cut sends", () => {
        const cut = store.channels.outbox.reconcile();
        if (cut) log.warn({ items: cut }, "channel sends cut by the last restart are marked uncertain");
      });
      unsubscribe();
      unsubscribe = deps.bus.on(onEvent);
      await phase("listing who was blocked before", () => blocks.adopt());
      await phase("handling messages left from before", () => inbound.resume());
      // A new account never connected (the panel closed while it was added) is not kept across a restart.
      await phase("dropping accounts never connected", async () => {
        for (const c of dropUnconnected(store)) await phase(`forgetting ${c.id}`, () => forget(c.id, c));
      });
      await Promise.allSettled(configs().map((c) => startOne(c)));
      await phase("resuming follow-ups", resumeFollowUps);
      delivery.kick();
      void stickers.nameUnnamed().catch((err) => log.warn({ err: errorMessage(err, 200) }, "stickers not named"));
    },
    async stop(): Promise<void> {
      rooms.stop();
      suggestions.stop();
      stopped = true;
      delivery.stop();
      for (const iv of typing.values()) clearInterval(iv);
      for (const cancel of escalations.values()) cancel();
      escalations.clear();
      unsubscribe();
      unsubscribe = () => {};
      typing.clear();
      await Promise.allSettled([...live.keys()].map(stopOne));
    },
  };
}

export type Channels = ReturnType<typeof createChannels>;
