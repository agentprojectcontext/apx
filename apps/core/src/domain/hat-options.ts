import type { AgentRecord } from "./agents.ts";
import type { Store } from "./store.ts";

/** The index prepends the summary to an agent's body. Editors already show it separately. */
export function hatInstructions(h: AgentRecord, text = h.prompt): string {
  const prefix = h.description && `${h.description}\n\n`;
  return prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

/** Compare the full source AND the approved reading. Never match by title, skill set or a truncated prompt. */
function identity(store: Store, h: AgentRecord): string {
  const body = hatInstructions(h);
  if (!body.trim() || body === h.description) return h.id;
  return JSON.stringify([
    h.role || h.name,
    h.description ?? "",
    body,
    hatInstructions(h, store.hatWords.text(h.id, h.prompt)),
    h.skills,
    !!h.prefer_skills,
    h.model_choice,
    h.tools,
    h.autonomy,
    h.rules,
    h.area,
    h.personality,
    h.orchestrator,
    h.serving,
    h.browser_profile,
    h.parent,
  ]);
}

/** One choice per job, not one record. This also covers earlier switches. Explicit references, the management list
 * and the undo journal keep every id; a local edit immediately separates the choices again. */
export function hatOptions(store: Store, local: AgentRecord[], picked: AgentRecord[]): AgentRecord[] {
  const off = new Set(store.settings.read("hats_off"));
  const seen = new Set<string>();
  const ids = new Set<string>();
  for (const h of [...picked, ...local.toSorted((a, b) => a.id.localeCompare(b.id))]) {
    if (off.has(h.id)) continue;
    const key = identity(store, h);
    if (seen.has(key)) continue;
    seen.add(key);
    ids.add(h.id);
  }
  return [...local, ...picked].filter((h) => ids.has(h.id));
}
