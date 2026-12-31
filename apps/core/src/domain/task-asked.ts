// The owner's own words behind a task. An agent that creates or changes a task while answering the owner passes on
// what they said as written, so whoever works it reads the request itself, not only that agent's brief.
// See DECISIONS.md#d-187.
import type { TaskAsked } from "@apx/protocol";
import { type Origin, outsideAgent, ownerAsked, ownerOrigin, type RunRecord } from "./runs.ts";
import type { Store } from "./store.ts";

/** Resolves legacy source ids only when the retained owner's message still establishes their origin. */
export function linkedOwnerWords(store: Store, words: TaskAsked[]): TaskAsked[] {
  return words.map((word) => {
    if (word.thread_id || !word.message_id) return word;
    const message = store.messages.get(word.message_id);
    if (message?.author.kind !== "user" || store.threads.context(message.thread_id).client) return word;
    return { ...word, thread_id: message.thread_id };
  });
}

/** How far back the owner's earlier messages in the same chat still belong to the request ("this repo" above). */
const BEFORE_MS = 10 * 60_000;
const BEFORE_KEPT = 2;

const textOf = (parts: { type: string; text?: string }[]) =>
  parts.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n");

/**
 * What the owner said in the turn `runId` answers: their message, and up to two they sent just before it in that chat.
 * Nothing when no message of the owner started the turn: a contact, a routine, another agent, or the work APX starts
 * on a task the owner gave (its input is the task, not their words).
 */
export function ownerWordsOf(store: Store, runId: string): TaskAsked[] {
  const run = store.runs.get(runId);
  const origin = run?.input?.origin;
  if (!run || !ownerOrigin(origin)) return [];
  const by = run.agent_id;
  const id = "message_id" in origin && typeof origin.message_id === "string" ? origin.message_id : undefined;
  const message = id ? store.messages.get(id) : undefined;
  if (message?.author.kind !== "user") return [];
  // A voice note's words are in the turn's input, not in the message's text parts.
  const said = (run.input?.text ?? "").trim();
  const since = Date.parse(message.created_at) - BEFORE_MS;
  // Said about a task they picked, it is about that task alone: what they wrote before it in this chat is not.
  const alone = origin.kind === "user" && origin.about_task;
  const before = (alone ? [] : store.messages.around(message.thread_id, message.seq, 12))
    .filter((m) => m.seq < message.seq && m.author.kind === "user" && Date.parse(m.created_at) >= since)
    .slice(-BEFORE_KEPT);
  return [...before, message].flatMap((m) => {
    const text = textOf(m.parts) || (m.id === message.id ? said : "");
    return text ? [{ text, at: m.created_at, by, message_id: m.id, thread_id: m.thread_id }] : [];
  });
}

/**
 * The owner's own word started this turn: their message, or their answer to something a turn they asked raised. Work
 * APX starts on a task they gave or accepted is not: its input is the task, not their words (their comment on it is).
 * Nor is a message a turn took while it worked: those words may say yes to a card (owner-yes.ts), never order the rest.
 */
export function ownerSaid(store: Store, runId: string): boolean {
  const askedIn = (id: string) => store.runs.get(store.inputs.get(id)?.run_id ?? "")?.input?.origin;
  const assigned = (o: Origin | undefined, depth = 0): boolean =>
    (o?.kind === "user" && Boolean(o.task_assignment) && !o.message_id) ||
    (o?.kind === "input_answer" && depth < 10 && assigned(askedIn(o.input_id), depth + 1));
  const origin = store.runs.get(runId)?.input?.origin;
  return ownerAsked(origin, askedIn) && !assigned(origin);
}

/** How many turns up a relay of the owner's order is followed: delegations, their results, background commands. */
const RELAY_DEPTH = 8;

/**
 * The turns this one carries on for: the one that delegated to it, the one whose delegation it hears back, the one
 * that started the command whose end it hears, the owner's turn whose plan it goes on with, or the one that left the
 * card they connected or saved. A task given to an agent is not followed: working it is not an order.
 */
function relayedFrom(store: Store, run: RunRecord): string[] {
  const o = run.input?.origin;
  const parent = (id: string) => store.runs.get(id)?.parent_run_id ?? [];
  switch (o?.kind) {
    case "agent":
      return outsideAgent(o.id) || o.task_assignment || o.session_followup || o.session_reply ? [] : [o.run_id];
    case "delegation_result":
      return [parent(o.run_id)].flat();
    case "delegation_results":
      return [...new Set(o.results.flatMap((r) => parent(r.run_id)))];
    case "job":
      return [store.jobs.get(o.job_id)?.run_id ?? []].flat();
    case "plan_continue":
      return o.after === "owner" ? [o.from_run] : [];
    case "connected":
      return [store.messages.get(o.message_id)?.run_id ?? []].flat();
    default:
      return [];
  }
}

/**
 * The turn whose owner's words this one carries on, itself or one up its chain of delegations, the turns that hear
 * their results and background commands' ends, and their answers to its cards (DECISIONS.md#d-322). A chain that starts with a routine, a background
 * check or an agent's own idea has none.
 */
export function ownerOrderRun(store: Store, runId: string): RunRecord | undefined {
  const seen = new Set<string>();
  const up = (id: string, depth: number): RunRecord | undefined => {
    const run = store.runs.get(id);
    // An outside app's chat never carries the owner's order on, whoever asked in it.
    if (!run || seen.has(id) || store.threads.context(run.thread_id).client) return undefined;
    seen.add(id);
    if (ownerSaid(store, id)) return run;
    if (depth >= RELAY_DEPTH) return undefined;
    for (const next of relayedFrom(store, run)) {
      const found = up(next, depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return up(runId, 0);
}

/** The owner's order in this same chat is what the turn goes on with: their message, or what followed from it here. */
export function ownerOrderHere(store: Store, runId: string): boolean {
  const order = ownerOrderRun(store, runId);
  return Boolean(order && order.thread_id === store.runs.get(runId)?.thread_id);
}

/** The owner's order reached this turn, directly or relayed (`ownerOrderRun`). */
export const ownerRelayed = (store: Store, runId: string): boolean => Boolean(ownerOrderRun(store, runId));

/** The owner's messages a turn took while it worked. */
const takenWords = (store: Store, run: RunRecord | undefined): string[] =>
  (run?.input?.owner_messages ?? []).flatMap((id) => {
    const m = store.messages.get(id);
    return m?.author.kind === "user" ? [textOf(m.parts)] : [];
  });

/**
 * What the owner said in the order this turn carries on, oldest first: the messages that started it or their answer,
 * what they said while that turn worked, and while this one does. Nothing without an order of theirs.
 */
export function ownerOrderWords(store: Store, runId: string): string[] {
  const order = ownerOrderRun(store, runId);
  if (!order) return [];
  const said = ownerWordsOf(store, order.id).map((w) => w.text);
  const typed = said.length ? [] : [order.input?.text ?? ""];
  const here = order.id === runId ? [] : takenWords(store, store.runs.get(runId));
  return [...said, ...typed, ...takenWords(store, order), ...here].filter(Boolean);
}

/**
 * A task this turn creates is the owner's: they asked in it or in a turn that relayed their order to it, or it runs a
 * routine they set up or a Flow they built. Any other task an agent creates is a proposal the owner accepts first
 * (DECISIONS.md#d-322).
 */
export function ownerOrdered(store: Store, runId: string, threadId: string): boolean {
  if (ownerRelayed(store, runId)) return true;
  return store.threads.get(threadId)?.kind === "routine" || Boolean(store.threads.context(threadId).flow_step);
}
