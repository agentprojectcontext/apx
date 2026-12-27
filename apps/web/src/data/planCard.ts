// A card the owner said yes to, shown as the core left it before its own update arrives.
import type { ChannelPlan, HatPlan } from "@apx/protocol";
import { data, upsertMessage } from "./state.ts";

export function showPlan(thread: string, id: string, part: ChannelPlan | HatPlan): void {
  data.set((s) => {
    const message = s.messages[thread]?.find((m) => m.id === id);
    if (!message) return {};
    const parts = message.parts.map((p) => (p.type === part.type && p.plan_id === part.plan_id ? part : p));
    return { messages: { ...s.messages, [thread]: upsertMessage(s.messages[thread], { ...message, parts }) } };
  });
}
