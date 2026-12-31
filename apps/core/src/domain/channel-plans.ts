// The cards that show how an account will answer people, in the chat that sets it up (DECISIONS.md#d-347).
import type { ChannelPlan } from "@apx/protocol";
import { digest } from "./own-tools.ts";
import { planCards } from "./plan-cards.ts";
import type { Store } from "./store.ts";

export const { find: planAt, inThread: plansIn, set: setPlan } = planCards<ChannelPlan>("channel_plan");

/** What a plan changes of the account, as it stands: a plan made on something else would undo what the owner did since. */
export function accountBase(store: Store, channel: string): string {
  const c = store.settings.read("channels").find((x) => x.id === channel);
  const kept = [
    c?.knowledge,
    c?.rules,
    c?.hours,
    c?.contacts?.appointments,
    c?.appointment_minutes,
    c?.research,
    c?.web_sites,
    c?.rooms?.names,
    c?.rooms?.rooms.map((r) => [r.id, r.mode]),
    // Only where it is on, so a card made before it existed still applies.
    ...(c?.rooms?.comments_alone ? ["comments_alone"] : []),
  ];
  return digest(kept.map((v) => v ?? null));
}
