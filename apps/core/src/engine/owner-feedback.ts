import type { Thread } from "@apx/protocol";
import { canReact } from "@apx/protocol/owner-reactions";
import type { Store } from "../domain/store.ts";

/** Recompute from current votes, never a durable preference. No words or emoji from messages enter the hint. */
export function ownerFeedback(store: Store, thread: Thread, agent: string) {
  const votes = store.messages
    .list(thread.id, 40)
    .flatMap((m) => {
      const vote = m.reactions?.find((r) => r.by === "owner")?.emoji;
      if (
        (vote !== "👍" && vote !== "👎") ||
        m.author.kind !== "agent" ||
        m.author.id !== agent ||
        !canReact(thread, m)
      )
        return [];
      const length = m.parts.reduce((n, p) => n + (p.type === "text" ? p.text.trim().length : 0), 0);
      return [{ vote, length }];
    })
    .slice(-3);
  if (votes.length < 3 || votes.some((v) => v.vote !== votes[0]?.vote)) return undefined;
  const useful = votes[0]?.vote === "👍";
  const style = votes.every((v) => v.length < 400) ? "short " : votes.every((v) => v.length > 1200) ? "long " : "";
  const hint = useful
    ? "Keep a similar presentation when it fits."
    : "Try a different explanation; check what was missing.";
  return `Style feedback only: the owner marked three recent ${style}answers of yours here ${useful ? "helpful" : "unhelpful"}. ${hint} Not a request, consent or permission.`;
}
