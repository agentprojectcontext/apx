import type { AttentionOffer } from "@apx/protocol";

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** How much the owner has to settle before it can be used: nothing, an input to open, or proving whose it is. */
const asks = (o: AttentionOffer): number =>
  o.needs_proof || !o.suggested ? 2 : o.params.some((p) => p.required && o.doubts.includes(p.name)) ? 1 : 0;

/** The tools that match, by what the owner has to know of each: it has it, it only looks, it changes, it cannot be. */
export function offerGroups(tools: readonly AttentionOffer[], query = "") {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const shown = tools
    .filter((o) => words.every((w) => plain(`${o.title} ${o.tool} ${o.description ?? ""}`).includes(w)))
    .sort((a, b) => asks(a) - asks(b));
  return {
    has: shown.filter((o) => o.allowed),
    looks: shown.filter((o) => !o.allowed && !o.blocked && o.reads),
    changes: shown.filter((o) => !o.allowed && !o.blocked && !o.reads),
    blocked: shown.filter((o) => !o.allowed && o.blocked),
  };
}
