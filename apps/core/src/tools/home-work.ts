// From Home, work apart starts when the owner asked for it and is asked on a card when they did not: one decision
// shared by start_session, task_create and delegate (DECISIONS.md#d-322).
import type { WorkOffer } from "@apx/protocol";
import { asksSeparateWork } from "../domain/separate-work.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrderRun, ownerOrderWords, ownerSaid, ownerWordsOf } from "../domain/task-asked.ts";
import { type OfferAt, offersIn, sameWork, setOffer, workOfferPrefs } from "../domain/work-offers.ts";
import type { ToolContext } from "./types.ts";

/** The work a call reaches for, as its card shows it. */
export type Draft = Omit<WorkOffer, "type" | "offer_id" | "state" | "thread_id">;

type Ctx = Pick<ToolContext, "agent" | "thread" | "run" | "untrusted" | "upsertPart">;

/** What the agent reads when a card now asks the owner. */
const OFFERED =
  "offered: a card in this chat asks the owner whether to start this apart or do it here. Say so in one line and stop.";
/** The owner keeps this kind of work in the chat ("Don't ask again" with Do it here). */
const KEEP_HERE = "not started: the owner wants this done here. Do it in this chat.";
/** The owner answered this card with Do it here. */
const CHOSE_HERE = "not started: the owner chose to do this here. Do it in this chat.";
const WAITS = "already offered: its card waits for the owner. Do not offer it again; say so in one line and stop.";

/**
 * Whether the owner asked: their words in the order this turn carries ask for work apart or name another agent.
 * Else what they kept with "Don't ask again"; always start never covers a turn that read outside content or follows
 * no order of theirs (DECISIONS.md#d-266).
 */
function way(store: Store, ctx: Ctx, kind: Draft["kind"]): "start" | "offer" | "here" {
  const order = ownerOrderRun(store, ctx.run.id);
  const others = store.agents
    .list()
    .filter((a) => a.id !== ctx.agent.id)
    .flatMap((a) => [a.name, a.slug ?? ""]);
  if (order && asksSeparateWork(ownerOrderWords(store, order), others)) return "start";
  const kept = workOfferPrefs(store)[kind];
  if (kept === "here") return "here";
  if (kept === "start" && order && !ctx.untrusted()) return "start";
  return "offer";
}

/** A yes to start it, at the start of the owner's words ("sí, arrancala", "dale", "ok", "go ahead"); never "Do it here". */
const YES =
  /^\s*(si|sip|dale|ok|okay|okey|listo|bueno|de una|arranca(la|lo)?|empeza(la|lo)?|yes|yeah|yep|sure|go ahead|start it)\b/;

/** The owner's own words in this turn say yes. Only an open card makes it a yes to something (DECISIONS.md#d-322). */
function saidYes(store: Store, runId: string): boolean {
  if (!ownerSaid(store, runId)) return false;
  const words = ownerWordsOf(store, runId).at(-1)?.text ?? store.runs.get(runId)?.input?.text ?? "";
  return YES.test(words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase());
}

export type HomeDecision =
  | { way: "start"; open?: OfferAt | undefined }
  | { way: "offer" }
  | { way: "done"; result: string };

/**
 * From Home: start (asked, kept as always start, or the owner's yes in words to its card still open), offer it on a
 * card, or what the agent reads instead (done here, already offered or started).
 */
export function homeDecision(store: Store, ctx: Ctx, draft: Draft): HomeDecision {
  const cards = offersIn(store, ctx.thread.id)
    .filter((o) => sameWork(o.part, draft))
    .flatMap((o) => live(store, o));
  const latest = cards[0];
  if (latest?.part.state === "here") return { way: "done", result: CHOSE_HERE };
  if (latest?.part.state === "started")
    return { way: "done", result: `already started in ${latest.part.thread_id}: do not start it again.` };
  const open = latest?.part.state === "offered" ? latest : undefined;
  // The owner's yes in words to the card, in a later turn of theirs, starts it as the card's button does.
  if (open && open.message.run_id !== ctx.run.id && saidYes(store, ctx.run.id)) return { way: "start", open };
  const chosen = way(store, ctx, draft.kind);
  if (chosen === "start") return { way: "start", open };
  if (chosen === "here") return { way: "done", result: KEEP_HERE };
  return open ? { way: "done", result: WAITS } : { way: "offer" };
}

/**
 * A task's card as its task stands now: one accepted on the board shows started, one closed while still offered is
 * gone (nothing waits on it any more).
 */
function live(store: Store, o: OfferAt): OfferAt[] {
  if (o.part.kind !== "task" || o.part.state !== "offered" || !o.part.task_id) return [o];
  const task = store.tasks.get(o.part.task_id);
  if (task?.state !== "open") return [];
  if (task.proposed) return [o];
  return [{ ...o, part: setOffer(store, o, { state: "started", thread_id: task.thread_id }) }];
}

/** Puts the card in the agent's message and returns what the agent reads. */
export function offerCard(ctx: Ctx, draft: Draft): string {
  const offer_id = newId("off");
  ctx.upsertPart((p) => p.type === "work_offer" && p.offer_id === offer_id, {
    type: "work_offer",
    offer_id,
    ...draft,
    state: "offered",
  });
  return OFFERED;
}

/** The card a start answered settles as started, with the chat the work runs in. */
export function cardStarted(store: Store, open: OfferAt | undefined, thread: string): void {
  if (open) setOffer(store, open, { state: "started", thread_id: thread });
}

/** A work's title from its brief: the first line, cut short. */
export const briefTitle = (brief: string, max = 120): string => {
  const line = brief.trim().split("\n")[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
