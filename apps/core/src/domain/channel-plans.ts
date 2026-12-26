// The cards that show how an account will answer people, in the chat that sets it up (DECISIONS.md#d-347).
import type { ChannelPlan, Message } from "@apx/protocol";
import { digest } from "./own-tools.ts";
import type { Store } from "./store.ts";

/** A card where it is: its message and its place among the message's parts. */
export type PlanAt = { message: Message; index: number; part: ChannelPlan };

const at = (message: Message): PlanAt[] =>
  message.parts.flatMap((part, index) => (part.type === "channel_plan" ? [{ message, index, part }] : []));

/** The cards in a chat's latest messages that carry one, newest first. */
export const plansIn = (store: Store, thread: string): PlanAt[] =>
  store.messages.withPart(thread, "channel_plan").flatMap((m) => at(m).reverse());

/** One card by its message and id, as stored now. */
export function planAt(store: Store, message: string, plan: string): PlanAt | undefined {
  const found = store.messages.get(message);
  return found ? at(found).find((p) => p.part.plan_id === plan) : undefined;
}

/** Changes a card where it is and tells the apps showing it. */
export function setPlan(store: Store, plan: PlanAt, change: Partial<ChannelPlan>): ChannelPlan {
  const now = planAt(store, plan.message.id, plan.part.plan_id) ?? plan;
  const part: ChannelPlan = { ...now.part, ...change };
  const parts = now.message.parts.map((p, i) => (i === now.index ? part : p));
  store.messages.setPart({ ...now.message, parts }, now.index);
  return part;
}

/** What a plan changes of the account, as it stands: a plan made on something else would undo what the owner did since. */
export function accountBase(store: Store, channel: string): string {
  const c = store.settings.read("channels").find((x) => x.id === channel);
  const kept = [c?.knowledge, c?.rules, c?.hours, c?.contacts?.appointments, c?.appointment_minutes];
  return digest(kept.map((v) => v ?? null));
}
