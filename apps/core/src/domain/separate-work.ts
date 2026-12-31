// Work apart from the chat (another agent, a task, a session, a fan-out) is the owner's call: the super-agent offers it
// unless they asked for it. See DECISIONS.md#d-322 and #d-365.
import { z } from "zod";
import type { Store } from "./store.ts";
import { ownerOrderRun, ownerOrderWords } from "./task-asked.ts";
import { isDoItHere } from "./work-offers.ts";

/** The argument of every tool that starts work apart. The core reads the owner's words too (engine/owner-meant.ts). */
export const askedArg = z
  .boolean()
  .optional()
  .describe("they asked for this apart, named who does it or agreed to its card, in any words; else a card asks them");

/**
 * What is known of the owner asking for a call: `meant`, a light model read it in their words; `claimed`, there was
 * none to ask, the agent says so and nothing from outside could have said it for them; `denied`, their words do not.
 */
export type OwnerAsked = "meant" | "claimed" | "denied";
type Asking = { run: { id: string }; asked?: OwnerAsked | undefined };

/** The owner's words that may ask for it: before their last "Do it here" on a card they ask for nothing any more. */
export function askWords(store: Store, runId: string): string[] {
  const words = ownerOrderWords(store, runId);
  return words.slice(words.findLastIndex(isDoItHere) + 1);
}

/** Whether the owner asked for this call, in words of theirs the turn carries on. */
export const askedApart = (store: Store, ctx: Asking): boolean =>
  (ctx.asked === "meant" || ctx.asked === "claimed") && askWords(store, ctx.run.id).length > 0;

/**
 * Whether work apart is the owner's call here: the super-agent carrying on their order. Routines, Flows, background
 * checks and tasks it was given keep their way: no owner's order is up their chain.
 */
export const ownersCall = (store: Store, agentId: string, runId: string): boolean =>
  store.agents.get(agentId)?.kind === "secretary" && Boolean(ownerOrderRun(store, runId));

/** Whether the super-agent must offer work apart instead of starting it: the owner did not ask for it. */
export const offerFirst = (store: Store, ctx: Asking & { agent: { id: string } }): boolean =>
  ownersCall(store, ctx.agent.id, ctx.run.id) && !askedApart(store, ctx);

/** What the super-agent reads when it reached for work apart the owner did not ask for. */
export const OFFER_INSTEAD =
  "not started: the owner did not ask for another agent, a task or a session here. If they did, in any words, call again with asked:true. Else do it yourself here, or offer it: start_session for a session or task_create for a task (with its assignee), with propose:true, puts a card in this chat for them to accept; say so in one line.";
