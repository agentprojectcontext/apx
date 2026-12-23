// The card that asks before starting work apart from Home (DECISIONS.md#d-322) and the owner's choice for it. Its own
// file, not actions.ts, so only the card and its setting load it.
import type { WorkOffer, WorkOfferChoice, WorkOfferPrefs } from "@apx/protocol";
import { ApxError } from "@apx/protocol/client";
import { client } from "./client.ts";
import { data, upsertMessage } from "./state.ts";

/** Why the core refused an answer, when it said; any other failure has none. */
export type OfferRefusal =
  | "needs_assignee"
  | "project_moving"
  | "agent_inactive"
  | "task_closed"
  | "proposal_changed"
  | "other";
const KNOWN = new Set<OfferRefusal>([
  "needs_assignee",
  "project_moving",
  "agent_inactive",
  "task_closed",
  "proposal_changed",
]);

export type OfferAnswer = {
  thread: string;
  message: string;
  offer: string;
  choice: "start" | "here";
  remember?: true;
  assignee?: string;
  /** What to do, for a task that has no brief. */
  description?: string;
};

/**
 * Answers a card; `idem` is the attempt's key, the same on a retry. The card shows its new state at once. A refusal
 * says which, and whether trying again is a new attempt (the core said why) or the same one (the answer was lost).
 */
export async function answerOffer(
  a: OfferAnswer,
  idem: string,
): Promise<
  { ok: true; part: WorkOffer; thread?: string; say?: string } | { ok: false; reason: OfferRefusal; final: boolean }
> {
  try {
    const r = await client.call(
      "offers.answer",
      {
        thread: a.thread,
        message: a.message,
        offer: a.offer,
        choice: a.choice,
        ...(a.remember ? { remember: a.remember } : {}),
        ...(a.assignee ? { assignee: a.assignee } : {}),
        ...(a.description ? { description: a.description } : {}),
      },
      idem,
    );
    showOffer(a.thread, a.message, r.part);
    return { ok: true, part: r.part, ...(r.thread ? { thread: r.thread } : {}), ...(r.say ? { say: r.say } : {}) };
  } catch (e) {
    const said = e instanceof ApxError ? (e.detail as { reason?: unknown } | undefined)?.reason : undefined;
    const reason = typeof said === "string" && KNOWN.has(said as OfferRefusal) ? (said as OfferRefusal) : "other";
    return { ok: false, reason, final: e instanceof ApxError };
  }
}

/** The card as the core keeps it now, in the message on screen. */
function showOffer(threadId: string, messageId: string, part: WorkOffer): void {
  data.set((s) => {
    const message = s.messages[threadId]?.find((m) => m.id === messageId);
    if (!message) return {};
    const parts = message.parts.map((p) => (p.type === "work_offer" && p.offer_id === part.offer_id ? part : p));
    return { messages: { ...s.messages, [threadId]: upsertMessage(s.messages[threadId], { ...message, parts }) } };
  });
}

export function loadOfferPrefs(): Promise<WorkOfferPrefs> {
  return client.call("offers.prefs", {});
}

export function saveOfferPrefs(change: { session?: WorkOfferChoice; task?: WorkOfferChoice }): Promise<WorkOfferPrefs> {
  return client.call("offers.set_prefs", change);
}
