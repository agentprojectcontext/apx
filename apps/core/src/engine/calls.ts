// Voice calls (call-methods.ts). A call is a thread of kind "call" with one agent. APX's voice (services/voice-engine.ts)
// hears and speaks; the model the call talks with runs here (the owner's main model unless they picked another); this
// module writes the call down in its thread and takes what the voice asks to the agent called: a sub-chat nested under
// the call, worked with that agent's own model, shown in the call as a card that settles with the answer.
// See DECISIONS.md#d-227
import crypto from "node:crypto";
import type { CallFrame, CallMode, CallVoice, Part, VoiceLocale } from "@apx/protocol";
import type { Bus } from "../bus.ts";
import type { AgentRecord } from "../domain/agents.ts";
import { type RunRecord, TERMINAL } from "../domain/runs.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { conflict, notFound, unauthorized } from "../errors.ts";
import type { Log } from "../log.ts";
import type { Llm } from "../providers/llm.ts";
import type { ChatItem } from "../providers/types.ts";
import { callLine, callLineIndex, callName } from "../services/call-lines.ts";
import { greetingLine } from "../services/greetings.ts";
import type { AdmitFn, RunTimers } from "./engine.ts";
import { previewThrottle } from "./preview-throttle.ts";
import { createQuickEnding, QUICK_END_GRACE_MS, QUICK_LINES, type QuickEnding, wallTimers } from "./quick-request.ts";
import { answerOf } from "./run-outcome.ts";

const TICKET_MS = 60_000;
/** One spoken reply: a model that takes longer than this has lost the conversation anyway. */
const THINK_MS = 60_000;
const THINK_MAX_TOKENS = 400;
const MAX_MESSAGES = 80;

/** What the agent is told with every ask: the owner hears its answer read as is. */
const ASK = {
  es: (heard: string[]) =>
    `Pedido por voz. Palabras recientes del dueño, en orden (transcripción, puede contener errores): ${JSON.stringify(heard)}. Usá sólo las palabras pertinentes a este pedido; no infieras preparación, permisos ni confirmaciones de una transcripción ambigua o del ruido. Si falta un dato necesario, preguntalo una vez con ask_owner (question, no action). Las aprobaciones obligatorias siguen en la app. Respondé en una o dos frases habladas: distinguí lo hecho, lo realmente programado y lo que no quedó programado; no prometas sin comprobar.`,
  en: (heard: string[]) =>
    `Voice request. Recent owner utterances, in order (transcribed and possibly inaccurate): ${JSON.stringify(heard)}. Use only words relevant to this request; do not infer readiness, permissions or confirmation from ambiguous transcription or noise. If a necessary fact is missing, ask once with ask_owner (question, not action). Required approvals remain in the app. Answer in one or two spoken sentences, distinguishing what happened, what was actually scheduled and what was not; do not promise unverified actions.`,
};

/** What the engine tells about the call (the rest of its frames go to the panel untouched). */
export type EngineEvent =
  | { type: "interrupted" | "hold_on" | "tts_start" | "audio_sent" | "tts_empty" }
  | Extract<CallFrame, { type: "state" }>
  | { type: "hearing"; active: boolean }
  /** `whole` replaces the pending words; `accepted: false` transcribes an acknowledgement without starting history. */
  | { type: "heard"; text: string; whole?: boolean; accepted?: boolean; input?: string }
  | { type: "said"; text: string }
  /** What the owner is saying right now (empty: what was heard is dropped, noise or the voice's own echo). */
  | { type: "partial"; text: string }
  /** The words of the line being spoken so far, as its audio plays. */
  | { type: "saying"; text: string }
  | { type: "turn_end" }
  | { type: "ask"; n: number; task: string }
  | { type: "question_read"; n: number; input: string }
  | { type: "answer"; n: number; input: string; heard: string }
  | { type: "think"; id: number; messages: unknown }
  | { type: "think_stop"; id: number }
  /** The voice is up and listening. */
  | { type: "ready" };

/**
 * What the engine is told about the call: an ask's answer, read to the owner as soon as nobody is talking; and the
 * model's reply as it streams.
 */
export type ToEngine =
  /** `working`: what the agent said on handing the ask on; its result comes later as another result. */
  | {
      type: "result";
      n: number;
      state: "done" | "failed" | "working" | "question" | "app";
      text: string;
      by?: string;
      input?: string;
    }
  | { type: "thought"; id: number; text: string }
  | { type: "thought_end"; id: number; error?: string }
  /** Words the owner typed in the call's chat, answered aloud as if said. */
  | { type: "typed"; text: string }
  | { type: "answer_received"; input: string }
  /** A quick request is over: the voice says `text` (none: nothing) and hangs up. */
  | { type: "end"; reason: string; text: string };

type Ask = {
  n: number;
  call: string;
  /** The call it was asked in: a later call in the same chat numbers its asks from 1 again. */
  from: Live;
  sub: string;
  message: string;
  started: number;
  input?: { id: string; spokenAt?: number };
  askedByVoice?: boolean;
  lastInput?: string;
};
type Live = {
  callId: string;
  startedAt: number;
  turn: number;
  thread: string;
  agent: string;
  lang: "es" | "en";
  mode: CallMode;
  /** The paired device the call talks through (absent: the panel). */
  device?: string | undefined;
  speaking?: string;
  /** The voice's message text before the line being spoken. */
  spoken: string;
  /** A wake-up is only a preview until the owner has said a real turn. */
  draft?: CallTicket | undefined;
  /** The owner's words in the chat while they still speak (and what the message said before), finished or dropped. */
  hearing?: { id: string; base: string };
  /** The owner's last message, while the voice has said nothing after it: what they say next joins it. */
  owner?: { id: string; text: string };
  send?: (f: ToEngine) => void;
  hangUp?: () => void;
  thinking: Map<number, AbortController>;
  utterances: { text: string; at: number }[];
  lastLineWasQuestion?: boolean;
  /** Only the question already audible when this utterance began can receive its words. */
  answerInput?: string | undefined;
  speech: number;
  dispatchedAt?: number;
  lastAsk: number;
  /** A quick request's endings (DECISIONS.md#d-289). */
  quick?: QuickEnding;
  salutations?: { hello: string; bye: string; locale: VoiceLocale; helloSpoken: boolean; byeSpoken: boolean };
};

export type CallTicket = {
  thread: string;
  agent: string;
  voice: CallVoice;
  locale: VoiceLocale;
  mode: CallMode;
  device?: string | undefined;
  /** The device played the greeting itself before the call began. */
  greeted?: boolean | undefined;
  helloIndex?: number;
  draft?: boolean;
  until: number;
};

/** A spoken reply's messages as the engine sent them: only plain system, user and assistant text goes to a model. */
function spoken(raw: unknown): ChatItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatItem[] = [];
  // The system prompt always goes: a long call keeps its rules and the [[task:]] protocol.
  const system = raw.filter((m) => (m as { role?: unknown })?.role === "system");
  const rest = raw.filter((m) => (m as { role?: unknown })?.role !== "system").slice(-MAX_MESSAGES);
  for (const m of [...system, ...rest]) {
    const role = (m as { role?: unknown })?.role;
    const content = (m as { content?: unknown })?.content;
    if (typeof content !== "string") continue;
    const text = content.slice(0, 20_000);
    if (role === "system") out.push({ role: "system", content: text });
    else if (role === "user") out.push({ role: "user", content: text });
    else if (role === "assistant") out.push({ role: "assistant", content: text });
  }
  return out;
}

export function createCalls(deps: {
  store: Store;
  bus: Bus;
  admit: AdmitFn;
  respond: (id: string, answer: { text: string }) => unknown;
  log: Log;
  llm: Llm;
  /** The models a call talks with, in order: the owner's pick, else their main model. */
  models: () => string[];
  now?: () => number;
  /** A quick request's silence and hang-up clocks. */
  timers?: RunTimers;
}) {
  const { store, log } = deps;
  const now = deps.now ?? Date.now;
  const timers = deps.timers ?? wallTimers;
  const tickets = new Map<string, CallTicket>();
  let live: Live | undefined;
  /** Asks by the sub-chat that answers them: the agent's turn, and its turns again as what it delegated comes back. */
  const asks = new Map<string, Ask>();

  const boss = () => store.agents.list().find((a) => a.kind === "secretary");
  const callable = (id: string | undefined): AgentRecord => {
    const a = id ? (store.agents.active(id) ? store.agents.get(id) : undefined) : boss();
    if (!a) throw notFound(id ? `agent ${id}` : "super-agent");
    return a;
  };

  const previews = previewThrottle(
    (thread, text) => store.threads.get(thread) && store.threads.patch(thread, { preview: text }),
    timers,
  );
  const preview = (thread: string, text: string) => previews.set(thread, text.slice(0, 200));

  /** The voice's message of this turn: its sentences go into one message, and the cards of what it asked too. */
  function voiceMessage(l: Live): string {
    if (l.speaking && store.messages.get(l.speaking)) return l.speaking;
    l.owner = undefined;
    l.speaking = store.messages.add({ thread_id: l.thread, author: { kind: "agent", id: l.agent }, parts: [] }).id;
    return l.speaking;
  }

  /** Sets the text of a message's last text part (or adds one), announcing only that part. */
  function setText(messageId: string, text: string) {
    const msg = store.messages.get(messageId);
    if (!msg) return;
    const at = msg.parts.findLastIndex((p) => p.type === "text");
    const last = msg.parts.length - 1;
    if (at >= 0 && at === last) {
      const parts = msg.parts.map((p, i) => (i === at && p.type === "text" ? { ...p, text } : p));
      store.messages.setPart({ ...msg, parts }, at);
    } else store.messages.update({ ...msg, parts: [...msg.parts, { type: "text", text }] });
  }

  function addPart(messageId: string, add: (parts: Part[]) => Part[]) {
    const msg = store.messages.get(messageId);
    if (msg) store.messages.update({ ...msg, parts: add(msg.parts) });
  }

  function hearWords(l: Live, text: string, whole = false) {
    if (l.dispatchedAt === l.speech) l.utterances = [];
    else if (whole) l.utterances.pop();
    else if (!l.lastLineWasQuestion && !l.owner) l.utterances = [];
    l.lastLineWasQuestion = false;
    l.utterances.push({ text: text.slice(0, 4000), at: now() });
    l.utterances = l.utterances.slice(-4);
    l.speech++;
  }

  function ask(l: Live, n: number, task: string) {
    if (!Number.isSafeInteger(n) || n <= l.lastAsk || typeof task !== "string" || !task.trim()) return;
    if (l.dispatchedAt === l.speech) return;
    const heard = l.utterances.filter((u) => now() - u.at <= THINK_MS * 1.5).map((u) => u.text);
    const title = heard.at(-1)?.trim();
    if (!title) return;
    l.lastAsk = n;
    l.dispatchedAt = l.speech;
    const agent = store.agents.get(l.agent);
    if (!agent) return;
    const sub = store.threads.create({
      kind: "agent",
      title: title.slice(0, 80),
      agent_ids: [agent.id],
      parent_id: l.thread,
    });
    store.threads.mergeContext(sub.id, { titled: true });
    const text = ASK[l.lang](heard);
    store.messages.add({ thread_id: sub.id, author: { kind: "user" }, parts: [{ type: "text", text }] });
    const message = voiceMessage(l);
    addPart(message, (parts) => [
      ...parts,
      { type: "subthread", thread_id: sub.id, agent_id: agent.id, title: title.slice(0, 120), state: "working" },
    ]);
    // The owner's own words, relayed by the voice: the agent's turn is the owner's, with its usual checks and model.
    asks.set(sub.id, { n, call: l.thread, from: l, sub: sub.id, message, started: now() });
    deps.admit({ thread_id: sub.id, agent_id: agent.id, trigger: "user", origin: { kind: "user" }, text });
  }

  /**
   * The agent handed the ask to someone whose report comes back to this chat: a delegation, or a task assigned to a
   * teammate. A task only noted down (no assignee, a proposal, a promise, its own) brings nothing back.
   */
  function handedOn(run: RunRecord): boolean {
    const agent = store.agents.get(run.agent_id);
    const self = new Set([run.agent_id, agent?.name.toLowerCase()].filter(Boolean));
    return store.runs.steps(run.id).some((s) => {
      if (s.state !== "ok") return false;
      if (s.tool === "delegate" || s.tool === "workflow") return true;
      if (s.tool !== "task_create") return false;
      const to = typeof s.args.assignee === "string" ? s.args.assignee.trim().toLowerCase() : "";
      return Boolean(to) && !self.has(to) && !s.args.propose && !s.args.owed_by;
    });
  }

  function pendingInput(a: Ask, run: RunRecord) {
    if (live !== a.from || run.agent_id !== live.agent || run.state !== "input-required") return;
    const pending = store.inputs.pending(a.sub).filter((input) => input.run_id === run.id);
    const card = pending[0];
    if (pending.length !== 1 || !card || a.lastInput === card.id) return;
    a.lastInput = card.id;
    const anotherQuestion = [...asks.values()].some(
      (other) =>
        other !== a && other.from === a.from && other.input && store.inputs.get(other.input.id)?.state === "pending",
    );
    const question =
      !anotherQuestion &&
      !a.askedByVoice &&
      card.kind === "question" &&
      !card.app_only &&
      !card.tool &&
      !card.approval &&
      !card.multi;
    if (question) a.askedByVoice = true;
    a.input = question ? { id: card.id } : undefined;
    const choices = card.options?.length
      ? `${live.lang === "es" ? "Opciones" : "Choices"}: ${card.options.join(", ")}.`
      : "";
    live.send?.({
      type: "result",
      n: a.n,
      state: question ? "question" : "app",
      ...(question ? { input: card.id } : {}),
      text: question
        ? [card.prompt, choices].filter(Boolean).join(" ")
        : live.lang === "es"
          ? card.kind === "confirm"
            ? "Para seguir, abrí el pedido en el chat de esta llamada y elegí si querés aprobar la acción."
            : "Para seguir, abrí el pedido en el chat de esta llamada y revisá la tarjeta."
          : card.kind === "confirm"
            ? "To continue, open the request in this call’s chat and choose whether to approve the action."
            : "To continue, open the request in this call’s chat and check the card.",
    });
  }

  function voiceAnswer(l: Live, e: Extract<EngineEvent, { type: "question_read" | "answer" }>) {
    const input = [...asks.values()].find((a) => a.from === l && a.n === e.n)?.input;
    if (!input || e.input !== input.id) return;
    const card = store.inputs.get(input.id);
    if (card?.state !== "pending" || card.kind !== "question" || card.app_only || card.tool || card.approval) return;
    if (e.type === "question_read") {
      input.spokenAt ??= l.speech;
      return;
    }
    const words = l.utterances.at(-1);
    if (
      l.answerInput !== input.id ||
      input.spokenAt === undefined ||
      l.speech <= input.spokenAt ||
      !words ||
      l.dispatchedAt === l.speech
    )
      return;
    if (now() - words.at > THINK_MS || typeof e.heard !== "string" || words.text.trim() !== e.heard.trim()) return;
    try {
      deps.respond(card.id, { text: words.text });
      l.send?.({ type: "answer_received", input: card.id });
      l.dispatchedAt = l.speech;
      l.utterances = [];
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "voice question was not answered");
    }
  }

  function answered(run: RunRecord) {
    const a = asks.get(run.thread_id);
    if (!a) return;
    if (!TERMINAL.has(run.state)) {
      pendingInput(a, run);
      return;
    }
    const answer = answerOf(store, run)?.trim() ?? "";
    // The agent handed the work on (a task for a teammate, a delegation): what it says now is said, and the call keeps
    // listening to this chat, where the teammate's report wakes it with the result.
    const waiting = run.state === "completed" && handedOn(run);
    if (!waiting) asks.delete(run.thread_id);
    const done = run.state === "completed" && Boolean(answer);
    addPart(a.message, (parts) =>
      parts.map((p) =>
        p.type === "subthread" && p.thread_id === a.sub
          ? {
              ...p,
              state: waiting ? "working" : run.state,
              ...(answer ? { summary: answer.slice(0, 4000) } : {}),
              ms: Math.max(0, now() - a.started),
              ...(run.end_reason ? { end_reason: run.end_reason } : {}),
            }
          : p,
      ),
    );
    if (live === a.from) live.quick?.tasks();
    if (live === a.from && (answer || !waiting)) {
      // A teammate's report woke the agent: the voice says who finished.
      const origin = run.trigger === "a2a_result" ? run.input?.origin : undefined;
      const by = origin?.kind === "agent" ? origin.name : undefined;
      live.send?.({
        type: "result",
        n: a.n,
        state: waiting ? "working" : done ? "done" : "failed",
        text: answer,
        ...(by ? { by } : {}),
      });
    }
  }

  function trace(l: Live, stage: string, turn = l.turn, warning = false) {
    const fields = { call: l.callId, turn, elapsedMs: now() - l.startedAt };
    if (warning) log.warn(fields, `call ${stage}`);
    else log.info(fields, `call ${stage}`);
  }

  /** One spoken reply from the call's model, streamed to the engine as it comes. */
  async function think(l: Live, id: number, raw: unknown) {
    const ac = new AbortController();
    const turn = ++l.turn;
    trace(l, "model requested", turn);
    let first = true;
    const timeout = AbortSignal.timeout(THINK_MS);
    let failure = "provider error";
    l.thinking.set(id, ac);
    l.quick?.thinking(true);
    let sent = 0;
    const send = (f: ToEngine) => {
      if (live !== l || ac.signal.aborted) return;
      if (first && f.type === "thought" && f.text) {
        first = false;
        trace(l, "first model text", turn);
      }
      l.send?.(f);
    };
    try {
      const models = deps.models();
      if (!models.length) {
        failure = "no model";
        throw new Error(failure);
      }
      const r = await deps.llm.complete({
        models,
        messages: spoken(raw),
        tools: [],
        cacheKey: l.thread,
        maxOutputTokens: THINK_MAX_TOKENS,
        signal: AbortSignal.any([ac.signal, timeout]),
        onText: (soFar) => {
          // A model that failed over starts again from nothing: only what is new goes down.
          if (soFar.length < sent) sent = 0;
          if (soFar.length > sent) send({ type: "thought", id, text: soFar.slice(sent) });
          sent = soFar.length;
        },
      });
      const full = typeof r.message.content === "string" ? r.message.content : "";
      if (full.length > sent) send({ type: "thought", id, text: full.slice(sent) });
      if (r.usage)
        store.auxCalls.add(
          { purpose: "call", thread_id: l.thread, project_id: store.threads.get(l.thread)?.project_id },
          r.model,
          r.usage,
        );
      if (!full.trim()) {
        failure = "empty reply";
        throw new Error(failure);
      }
      if (!ac.signal.aborted) trace(l, "model completed", turn);
      send({ type: "thought_end", id });
    } catch {
      if (!ac.signal.aborted) {
        trace(l, timeout.aborted ? "model timeout" : `model failed: ${failure}`, turn, true);
        // A quick request cannot go on without its model: the voice says it did not get it and hangs up.
        if (l.quick && live === l) l.quick.failed();
        else send({ type: "thought_end", id, error: "the model did not answer" });
      }
    } finally {
      if (ac.signal.aborted) trace(l, "model cancelled", turn);
      l.thinking.delete(id);
      l.quick?.thinking(false);
    }
  }

  /**
   * A quick request ends by the owner's goodbye, by silence, or when the voice did not understand: the engine says the
   * last line and hangs up; one that does not is hung up by the core.
   */
  function quickEnding(l: Live, locale: VoiceLocale, name: string): QuickEnding {
    return createQuickEnding({
      locale,
      names: [name],
      timers,
      pending: () => [...asks.values()].filter((a) => a.from === l).length,
      end: (reason, line) => {
        if (live !== l) return;
        log.info({ thread: l.thread, reason }, "quick request ending");
        for (const ac of l.thinking.values()) ac.abort();
        if (reason === "goodbye" && l.salutations) line = l.salutations.bye;
        if (l.send) l.send({ type: "end", reason, text: line });
        else endLive(l.thread);
        timers.after(QUICK_END_GRACE_MS, () => {
          if (live === l) endLive(l.thread);
        });
      },
    });
  }

  deps.bus.on((e) => {
    if (e.type !== "run.updated" || !asks.has(e.run.thread_id)) return;
    const run = store.runs.get(e.run.id);
    if (run) answered(run);
  });

  /** A call where the owner said nothing (it never connected, or was hung up at once) leaves no chat behind. */
  function dropSilent(thread: string) {
    if (live?.thread === thread) return;
    if ([...tickets.values()].some((t) => t.thread === thread)) return;
    // A call cut off as APX closes finds the store closed: `sweep` takes it at the next start.
    try {
      if (store.threads.get(thread)?.kind !== "call") return;
      if (store.messages.list(thread, 1_000).some((m) => m.author.kind === "user")) return;
      store.tx(() => {
        store.notifications.dropThreads([thread]);
        store.threads.remove([thread]);
      });
      log.info({ thread }, "call with nothing said removed");
    } catch (err) {
      log.warn({ thread, err: err instanceof Error ? err.message : String(err) }, "call with nothing said not removed");
    }
  }

  function endLive(thread: string) {
    if (live?.thread !== thread) {
      // Hung up before it connected: its ticket lets nobody in any more.
      for (const [k, t] of tickets) if (t.thread === thread) tickets.delete(k);
      dropSilent(thread);
      return;
    }
    const { hangUp, thinking, quick, callId, startedAt } = live;
    quick?.stop();
    for (const ac of thinking.values()) ac.abort();
    live = undefined;
    previews.flush(thread);
    log.info({ thread, call: callId, elapsedMs: now() - startedAt }, "call ended");
    hangUp?.();
    dropSilent(thread);
  }

  function rotateSpokenLine(l: Live, text: string) {
    const lines = l.salutations;
    if (!lines || !text.trim()) return;
    for (const kind of ["hello", "bye"] as const) {
      const spokenKey = kind === "hello" ? "helloSpoken" : "byeSpoken";
      if (!lines[spokenKey] && lines[kind].replace(/\s+/g, " ").startsWith(text.trim().replace(/\s+/g, " "))) {
        callLineIndex(store, kind, l.mode, lines.locale, true);
        lines[spokenKey] = true;
      }
    }
  }

  function keepDraft(l: Live) {
    const t = l.draft;
    if (!t) return;
    store.threads.create({
      id: l.thread,
      kind: "call",
      title: t.locale === "en-US" ? "Voice request" : "Pedido por voz",
      agent_ids: [l.agent],
    });
    store.threads.mergeContext(l.thread, {
      titled: true,
      call: { mode: l.mode, ...(l.device ? { device: l.device } : {}) },
    });
    l.draft = undefined;
  }

  /** What the engine tells, as a quick request's clock reads it. */
  function follow(q: QuickEnding, e: EngineEvent, awaitingAnswer: boolean) {
    if (e.type === "ready") q.ready();
    else if (e.type === "hearing") q.activity(e.active);
    else if (e.type === "partial") q.partial(e.text);
    else if (e.type === "heard") q.heard(e.text, awaitingAnswer);
    else if (e.type === "saying" || (e.type === "state" && e.state === "speaking")) q.saying();
    else if (e.type === "said") q.said(e.text);
    else if (e.type === "turn_end") q.turnEnd();
  }

  return {
    status: () => ({ live: live?.thread, device: live?.device, mode: live?.mode }),
    /** Whether a call has a model to talk with. */
    hasModel: () => deps.models().length > 0,

    /** A call's thread (a new one, or the call it goes on in) and the ticket its socket redeems once. */
    start(p: {
      agent_id?: string | undefined;
      voice: CallVoice;
      locale: VoiceLocale;
      thread?: string | undefined;
      mode?: CallMode | undefined;
      /** The paired device placing the call. */
      device?: string | undefined;
      greeted?: boolean | undefined;
    }) {
      if (live) throw conflict("a call is already going on");
      let thread = p.thread ? store.threads.get(p.thread) : undefined;
      // One whose chat is gone (nothing was ever said in it) starts anew.
      if (thread && thread.kind !== "call") throw notFound("call");
      // Calling again from a call's chat calls the same agent.
      const agent = callable(thread?.agent_ids[0] ?? p.agent_id);
      const mode = p.mode ?? "call";
      const draft = !thread && mode === "quick";
      if (!thread && !draft) {
        thread = store.threads.create({
          kind: "call",
          title: mode === "quick" ? (p.locale === "en-US" ? "Voice request" : "Pedido por voz") : "Call",
          agent_ids: [agent.id],
        });
        store.threads.mergeContext(thread.id, { titled: true });
      }
      // Where the call talks through, shown in its chat: a voice channel on the owner's phone, or this panel.
      const threadId = thread?.id ?? newId("th");
      if (thread)
        store.threads.mergeContext(threadId, {
          call: { mode: thread.call?.mode ?? mode, ...(p.device ? { device: p.device } : {}) },
        });
      for (const [k, t] of tickets)
        if (t.until < now()) {
          tickets.delete(k);
          dropSilent(t.thread);
        }
      const ticket = crypto.randomBytes(24).toString("base64url");
      tickets.set(ticket, {
        thread: threadId,
        draft,
        agent: agent.id,
        voice: p.voice,
        locale: p.locale,
        mode,
        ...(p.device ? { device: p.device } : {}),
        ...(p.greeted ? { greeted: true, helloIndex: callLineIndex(store, "hello", mode, p.locale) } : {}),
        until: now() + TICKET_MS,
      });
      // The device never came for it: the call did not happen.
      timers.after(TICKET_MS, () => {
        if (tickets.delete(ticket)) dropSilent(threadId);
      });
      return { thread_id: threadId, ticket, expires_in: TICKET_MS / 1000 };
    },

    /** The socket's way in: a ticket used once, before it expires. What the engine needs to know about the call. */
    redeem(ticket: string) {
      const t = tickets.get(ticket);
      tickets.delete(ticket);
      if (!t || t.until < now() || live) {
        if (t) dropSilent(t.thread);
        if (t && live && t.until >= now()) throw conflict("a call is already going on");
        throw unauthorized("the call's ticket expired");
      }
      const agent = callable(t.agent);
      const lang = t.locale === "en-US" ? "en" : "es";
      const l: Live = {
        callId: crypto.randomUUID(),
        startedAt: now(),
        turn: 0,
        thread: t.thread,
        agent: agent.id,
        lang,
        mode: t.mode,
        device: t.device,
        thinking: new Map(),
        utterances: [],
        speech: 0,
        lastAsk: 0,
        spoken: "",
        draft: t.draft ? t : undefined,
      };
      if (t.mode === "quick") l.quick = quickEnding(l, t.locale, agent.name);
      live = l;
      log.info({ call: l.callId, thread: t.thread, agent: agent.id, mode: t.mode, device: t.device }, "call started");
      const owner = callName(store);
      l.salutations = {
        hello: greetingLine(t.mode, t.locale, owner, t.helloIndex ?? callLineIndex(store, "hello", t.mode, t.locale)),
        bye: callLine("bye", t.locale, owner, callLineIndex(store, "bye", t.mode, t.locale)),
        locale: t.locale,
        helloSpoken: t.greeted === true,
        byeSpoken: false,
      };
      if (t.greeted) callLineIndex(store, "hello", t.mode, t.locale, true);
      const ownerName = owner || "the owner";
      const isBoss = agent.kind === "secretary";
      return {
        thread: t.thread,
        setup: {
          voice: t.voice,
          locale: t.locale,
          mode: t.mode,
          owner,
          greeting: l.salutations.hello,
          farewell: l.salutations.bye,
          confused: QUICK_LINES[t.locale].confused,
          greeted: t.greeted ? ("1" as const) : ("" as const),
          agent: agent.name,
          who: isBoss
            ? `${ownerName}'s personal assistant in APX`
            : `one of ${ownerName}'s agents in APX${agent.role ? ` (${agent.role})` : ""}`,
          // What whisper is told to expect: the agents' names, said often on a call.
          names: store.agents
            .list()
            .map((x) => x.name)
            .slice(0, 30)
            .join(", "),
          reach: isBoss
            ? `all of ${ownerName}'s projects, agents, memory, mail, calendar, web and tools`
            : `${agent.name}'s own projects, tools and memory`,
        },
      };
    },

    /** The engine's link for the live call: what it tells is written down, asks go to the agent called. */
    attach(thread: string, send: (f: ToEngine) => void, hangUp: () => void) {
      if (live?.thread !== thread) return;
      live.send = send;
      live.hangUp = hangUp;
    },

    hear(thread: string, e: EngineEvent) {
      const l = live;
      if (!l || l.thread !== thread) return;
      // Only fixed labels, never transcripts, audio, provider errors or arbitrary frame fields.
      if (e.type === "heard") trace(l, e.accepted === false ? "transcript ignored" : "transcript received", l.turn + 1);
      if (e.type === "state" && e.state === "transcribing") trace(l, "transcribing", l.turn + 1);
      if (e.type === "hold_on") trace(l, "wait phrase");
      if (e.type === "tts_start") trace(l, "speech requested");
      if (e.type === "audio_sent") trace(l, "first audio sent");
      if (e.type === "tts_empty") trace(l, "speech without audio", l.turn, true);
      if (e.type === "interrupted") trace(l, "interrupted");
      if (e.type === "turn_end") trace(l, "turn ended");
      if (e.type === "said") rotateSpokenLine(l, e.text);
      if (l.quick)
        follow(
          l.quick,
          e,
          e.type === "heard" &&
            [...asks.values()].some(
              (a) => a.from === l && a.input && store.inputs.get(a.input.id)?.state === "pending",
            ),
        );
      if (l.draft) {
        if (e.type === "heard" && e.text.trim() && e.accepted !== false && !l.quick?.over) keepDraft(l);
        else return;
      }
      if (e.type === "ready") return;
      // A quick request that is ending asks its model nothing more.
      if ((e.type === "think" || e.type === "ask" || e.type === "answer") && l.quick?.over) return;
      const join = (a: string, b: string) => `${a} ${b}`.trim();
      if (e.type === "partial") {
        // The owner's words show in the chat as they speak, in their last message while the voice has not answered it;
        // empty drops them (noise, or the voice's own echo).
        if (e.text.trim()) {
          if (!l.hearing || !store.messages.get(l.hearing.id)) {
            const last = l.owner && store.messages.get(l.owner.id) ? l.owner : undefined;
            l.hearing = last
              ? { id: last.id, base: last.text }
              : {
                  id: store.messages.add({ thread_id: thread, author: { kind: "user" }, parts: [] }).id,
                  base: "",
                };
          }
          setText(l.hearing.id, join(l.hearing.base, e.text));
        } else if (l.hearing) {
          if (l.hearing.base) setText(l.hearing.id, l.hearing.base);
          else store.messages.drop(thread, [l.hearing.id]);
          l.hearing = undefined;
        }
      } else if (e.type === "heard") {
        if (!e.text.trim()) return;
        hearWords(l, e.text, e.whole);
        l.answerInput = e.input;
        l.speaking = undefined;
        l.spoken = "";
        const last = l.owner && store.messages.get(l.owner.id) ? l.owner : undefined;
        const into =
          l.hearing && store.messages.get(l.hearing.id) ? l.hearing : last && { id: last.id, base: last.text };
        const text = e.whole ? e.text : join(into?.base ?? "", e.text);
        const id =
          into?.id ??
          store.messages.add({ thread_id: thread, author: { kind: "user" }, parts: [{ type: "text", text }] }).id;
        if (into) setText(id, text);
        l.owner = { id, text };
        l.hearing = undefined;
        preview(thread, e.text);
      } else if (e.type === "saying" || e.type === "said") {
        // The line being spoken grows word by word with its audio; "said" ends it.
        const fresh = !l.speaking || !store.messages.get(l.speaking);
        const id = voiceMessage(l);
        if (fresh) {
          l.spoken = "";
          l.lastLineWasQuestion = false;
        }
        const text = `${l.spoken} ${e.text}`.trim();
        setText(id, text);
        if (e.type === "said") {
          l.lastLineWasQuestion ||= e.text.includes("?");
          l.spoken = text;
          preview(thread, e.text);
        }
      } else if (e.type === "turn_end") {
        l.speaking = undefined;
        l.spoken = "";
      } else if (e.type === "ask") {
        ask(l, e.n, e.task);
        l.quick?.tasks();
      } else if (e.type === "question_read" || e.type === "answer") {
        voiceAnswer(l, e);
      } else if (e.type === "think") {
        void think(l, e.id, e.messages);
      } else if (e.type === "think_stop") {
        l.thinking.get(e.id)?.abort();
      }
    },

    /** What the owner typed in the live call's chat: written as theirs and answered aloud. False when not live. */
    typed(thread: string, text: string): boolean {
      const l = live;
      if (!l || l.thread !== thread || !l.send || l.quick?.over) return false;
      if (!text.trim()) return false;
      keepDraft(l);
      l.speaking = undefined;
      l.spoken = "";
      l.owner = undefined;
      l.hearing = undefined;
      hearWords(l, text);
      l.answerInput = [...asks.values()].find(
        (a) => a.from === l && a.input?.spokenAt !== undefined && store.inputs.get(a.input.id)?.state === "pending",
      )?.input?.id;
      store.messages.add({ thread_id: thread, author: { kind: "user" }, parts: [{ type: "text", text }] });
      preview(thread, text);
      l.send({ type: "typed", text });
      return true;
    },

    /** At start no call goes on: the ones cut off before a word was said, when APX closed, leave no chat either. */
    sweep() {
      for (const id of store.threads.emptyCalls()) dropSilent(id);
    },

    /** The call is over (hung up, the socket dropped, the engine stopped). Asks still running finish in their chats. */
    end: endLive,
  };
}

export type Calls = ReturnType<typeof createCalls>;
