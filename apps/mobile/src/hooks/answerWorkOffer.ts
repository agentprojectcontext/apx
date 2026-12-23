// The owner's answer on the card that asks before starting work apart from Home (DECISIONS.md#d-322).
import { type ApxClient, ApxError, type Message } from "../protocol";

export type WorkOffer = Extract<Message["parts"][number], { type: "work_offer" }>;
/** Why the core refused an answer, when it said; any other failure is `other`. */
export type OfferRefusal =
  | "needs_assignee"
  | "project_moving"
  | "agent_inactive"
  | "task_closed"
  | "proposal_changed"
  | "other";
const KNOWN = new Set<string>([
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
};
export type OfferResult =
  | { ok: true; part: WorkOffer; thread?: string; say?: string }
  | { ok: false; reason: OfferRefusal; final: boolean };

/**
 * Answers a card; `idem` is the attempt's key, the same on a retry so the core never starts the work twice. `final`
 * says the core answered (a new try is a new attempt); otherwise the answer may have been lost.
 */
export async function answerWorkOffer(client: ApxClient, a: OfferAnswer, idem: string): Promise<OfferResult> {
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
      },
      idem,
    );
    return { ok: true, part: r.part, ...(r.thread ? { thread: r.thread } : {}), ...(r.say ? { say: r.say } : {}) };
  } catch (error) {
    const said = error instanceof ApxError ? (error.detail as { reason?: unknown } | undefined)?.reason : undefined;
    const reason = typeof said === "string" && KNOWN.has(said) ? (said as OfferRefusal) : "other";
    return { ok: false, reason, final: error instanceof ApxError };
  }
}
