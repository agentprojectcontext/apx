// What the owner asks for in this very turn, for the few acts on a task that are theirs alone: stopping it and letting a
// stopped one go on (DECISIONS.md#d-326). Stricter than an order that reached the turn (task-asked.ts): a routine, a Flow
// step, a relay between agents and words read outside carry orders, never this.
import { type HoldAsk, holdAsked } from "./owner-intent.ts";
import { ownerSpoke } from "./owner-yes.ts";
import { fromOutside, proposalFrom } from "./proposal-source.ts";
import { ownerOrigin } from "./runs.ts";
import type { Store } from "./store.ts";
import { ownerOrdered } from "./task-asked.ts";

type Turn = { run_id: string; thread_id: string };

/** Nothing outside the owner's world started this turn or is in what it read. */
const nothingOutside = (store: Store, runId: string): boolean =>
  !fromOutside(store, runId) && !proposalFrom(store, runId);

/** Their own messages in this turn ask for it, the last one that says either way: never a routine's or a Flow's text. */
function asked(store: Store, turn: Turn, what: HoldAsk): boolean {
  if (!ownerOrigin(store.runs.get(turn.run_id)?.input?.origin)) return false;
  if (store.threads.get(turn.thread_id)?.kind === "routine" || store.threads.context(turn.thread_id).flow_step)
    return false;
  return holdAsked(ownerSpoke(store, turn.run_id).map((s) => s.text)) === what;
}

/** The owner asks, in this turn, for a stopped task to go on, and no outside content is in it. */
export const ownerAsksToGoOn = (store: Store, turn: Turn): boolean =>
  asked(store, turn, "go_on") && nothingOutside(store, turn.run_id);

/** Stopping undoes nothing, so an order of theirs is enough; with outside content in the turn, only their own words. */
export const ownerAsksToStop = (store: Store, turn: Turn): boolean =>
  asked(store, turn, "stop") ||
  (ownerOrdered(store, turn.run_id, turn.thread_id) && nothingOutside(store, turn.run_id));
