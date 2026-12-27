// The cards an agent shows in a chat and only the owner applies, kept as parts of its messages: how an account answers
// (DECISIONS.md#d-347) and a hat it wrote (DECISIONS.md#d-349).
import type { ChannelPlan, HatPlan, Message } from "@apx/protocol";
import type { Store } from "./store.ts";

type Plan = ChannelPlan | HatPlan;
/** A card where it is: its message and its place among the message's parts. */
export type CardAt<P extends Plan> = { message: Message; index: number; part: P };

export function planCards<P extends Plan>(type: P["type"]) {
  const at = (message: Message): CardAt<P>[] =>
    message.parts.flatMap((part, index) => (part.type === type ? [{ message, index, part: part as P }] : []));
  /** One card by its message and id, as stored now. */
  const find = (store: Store, message: string, plan: string): CardAt<P> | undefined => {
    const found = store.messages.get(message);
    return found ? at(found).find((p) => p.part.plan_id === plan) : undefined;
  };
  return {
    find,
    /** The cards in a chat's latest messages that carry one, newest first. */
    inThread: (store: Store, thread: string): CardAt<P>[] =>
      store.messages.withPart(thread, type).flatMap((m) => at(m).reverse()),
    /** Changes a card where it is and tells the apps showing it. */
    set(store: Store, plan: CardAt<P>, change: Partial<P>): P {
      const now = find(store, plan.message.id, plan.part.plan_id) ?? plan;
      const part: P = { ...now.part, ...change };
      const parts = now.message.parts.map((p, i) => (i === now.index ? part : p));
      store.messages.setPart({ ...now.message, parts }, now.index);
      return part;
    },
  };
}
