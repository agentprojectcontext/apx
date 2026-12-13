// A turn's blocks, sent when they change. What a turn carries about the chat's standing state (its task, its plan, the
// folder) is the same from one turn to the next: stored in every turn it filled the history with copies. A block is
// sent once and then again only when its text changes or the turn that showed it leaves the model's view, so the
// stored prefix never changes. See DECISIONS.md#d-314
import { createHash } from "node:crypto";
import type { InputBlock } from "./context.ts";

/** Per block name: the text last sent (by hash) and the model log seq of the turn that carried it. */
export type BlocksShown = Record<string, { hash: string; at: number }>;

/** Blocks said anew each turn: the clock, what has its own bookkeeping (roster, notes) and what tells of one event. */
const EVERY_TURN = new Set([
  "context",
  "agents",
  "memory",
  "withdrawn cards",
  "owner feedback",
  "research finding",
  "meanwhile",
  "last talk",
  "message",
]);

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/**
 * `blocks` without the ones the model still has in view unchanged. `inView` says whether the turn logged at a model
 * log seq is still in the history this turn sends. `state` names the blocks this turn looked up that tell a state (a task, a plan): one of them shown before and absent
 * now is said to be over, since silence means "unchanged". `next` is what to keep once the input's seq is known.
 */
export function changedBlocks(
  blocks: InputBlock[],
  shown: BlocksShown | undefined,
  inView: (at: number) => boolean,
  state: ReadonlySet<string> = new Set(),
): { blocks: InputBlock[]; next: (at: number) => BlocksShown } {
  const live = Object.fromEntries(Object.entries(shown ?? {}).filter(([, s]) => inView(s.at)));
  const sent = new Map<string, string>();
  const out = blocks.filter((b) => {
    if (EVERY_TURN.has(b.name)) return true;
    const hash = hashOf(b.text);
    if (live[b.name]?.hash === hash) return false;
    sent.set(b.name, hash);
    return true;
  });
  const now = new Set(blocks.map((b) => b.name));
  const over = Object.keys(live).filter((name) => state.has(name) && !now.has(name));
  if (over.length) {
    const at = out.findIndex((b) => b.name === "message");
    out.splice(at < 0 ? out.length : at, 0, { name: "over", text: `[no longer applies: ${over.join(", ")}]` });
  }
  return {
    blocks: out,
    next: (at) => ({
      ...Object.fromEntries(Object.entries(live).filter(([name]) => !over.includes(name))),
      ...Object.fromEntries([...sent].map(([name, hash]) => [name, { hash, at }])),
    }),
  };
}
