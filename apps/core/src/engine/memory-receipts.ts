import type { Memory, Part } from "@apx/protocol";
import { canUseChatMemory, memoryEligibleChat } from "../domain/chat-access.ts";
import { canSee, sharedWords } from "../domain/memories.ts";
import { memorySettings } from "../domain/memory-settings.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import type { MemoryIndex } from "./memory-index.ts";

type Receipt = Extract<Part, { type: "notice" }>;
const pending = (p: Part): p is Receipt =>
  p.type === "notice" && p.code === "memory.saved" && p.vars?.variant === "checking";
const negative = /\b(no|not|never|without|avoid|nunca|sin|evitar|jamás|don't|instead|dejar de)\b/iu;
const numbers = (s: string) => (s.match(/\d+(?:[.,:]\d+)*/g) ?? []).join(" ");

// A difference is a reason to compare, not evidence that the newer note replaces the older one.
export function compareNotes(text: string, others: readonly string[]) {
  let related = false;
  for (const other of others) {
    if (sharedWords(other, text) < 2) continue;
    if (negative.test(text) !== negative.test(other) || numbers(text) !== numbers(other)) return "compare";
    related = true;
  }
  return related ? "related" : "checked";
}

/** The receipt is the checkpoint. A retry can only update the original, still pending part, never a note. */
export async function checkReceipts(store: Store, index: MemoryIndex, run: RunRecord, stopped: () => boolean) {
  const view = { agent_id: run.agent_id, project_id: store.threads.get(run.thread_id)?.project_id };
  const visible = (m: Memory | undefined): m is Memory => {
    const thread = store.threads.get(run.thread_id);
    return (
      !!m &&
      !m.forgotten_at &&
      !!thread &&
      !thread.archived &&
      thread.project_id === view.project_id &&
      thread.agent_ids.includes(run.agent_id) &&
      store.agents.active(run.agent_id) &&
      memorySettings(store).mode !== "off" &&
      memoryEligibleChat(store, thread) &&
      canSee(view, m) &&
      canUseChatMemory(store, thread, m)
    );
  };
  for (const msg of store.messages.ofRun(run.thread_id, run.id)) {
    for (const [at, part] of msg.parts.entries()) {
      if (!pending(part) || stopped()) continue;
      const note = store.memories.get(String(part.vars?.note));
      let variant = "unchecked";
      if (visible(note) && note.revision === part.vars?.revision && note.text === part.detail) {
        try {
          const found = await index.search({
            view,
            scope: note.scope,
            query: note.text,
            exclude: [note.id],
            limit: 12,
          });
          if (stopped()) return;
          const live = store.memories.get(note.id);
          if (visible(live) && live.revision === note.revision) {
            const others = found.flatMap((hit) => {
              const m = store.memories.get(hit.id);
              return visible(m) &&
                m.id !== note.id &&
                m.scope === note.scope &&
                m.agent_id === note.agent_id &&
                m.project_id === note.project_id &&
                m.revision === hit.revision
                ? [m.text]
                : [];
            });
            variant = compareNotes(live.text, others);
          }
        } catch {
          if (stopped()) return;
        }
      }
      const current = store.messages.get(msg.id);
      const receipt = current?.parts[at];
      if (
        !current ||
        current.run_id !== run.id ||
        !receipt ||
        !pending(receipt) ||
        receipt.vars?.note !== part.vars?.note ||
        receipt.vars?.revision !== part.vars?.revision
      )
        continue;
      const parts = [...current.parts];
      parts[at] = { ...receipt, vars: { ...receipt.vars, variant } };
      store.messages.setPart({ ...current, parts }, at);
    }
  }
}
