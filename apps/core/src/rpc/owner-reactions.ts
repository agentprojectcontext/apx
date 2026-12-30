import { SUPER_AGENT_ID } from "@apx/protocol";
import { canReact } from "@apx/protocol/owner-reactions";
import type { Store } from "../domain/store.ts";
import { badRequest, notFound } from "../errors.ts";
import type { Handlers } from "./router.ts";

const OFFERED = "first_owner_reaction";

/** Keep the note on the reaction itself. A separate turn could displace a pending choice or interrupt work. */
export function reactionHandlers(store: Store) {
  function current(thread: string, message: string) {
    const chat = store.threads.get(thread);
    const target = store.messages.get(message);
    if (!chat || target?.thread_id !== thread) throw notFound("answer");
    if (!canReact(chat, target)) throw badRequest("Only an agent answer in your chat can receive feedback");
    return target.reactions?.find((r) => r.by === "owner");
  }
  return {
    "threads.react": ({ thread, message, emoji }) =>
      store.tx(() => {
        const mine = current(thread, message);
        if ((mine?.emoji ?? null) !== emoji) {
          let guide = mine?.guide;
          if (emoji && !store.settings.get(OFFERED)) {
            const agent = store.agents.list().find((a) => a.kind === "secretary") ?? store.agents.get(SUPER_AGENT_ID);
            if (agent) guide = { name: agent.name, explained: false };
            store.settings.set(OFFERED, "1");
          }
          store.messages.setReaction(message, "owner", emoji ?? "", guide);
        }
        return { ok: true as const };
      }),
    "threads.reaction_guide": ({ thread, message, explain }) =>
      store.tx(() => {
        // A late answer from another device cannot reverse a choice or put a removed reaction back.
        const mine = current(thread, message);
        if (mine?.guide && !mine.guide.explained)
          store.messages.setReaction(
            message,
            "owner",
            mine.emoji,
            explain ? { ...mine.guide, explained: true } : undefined,
          );
        return { ok: true as const };
      }),
  } satisfies Partial<Handlers>;
}
