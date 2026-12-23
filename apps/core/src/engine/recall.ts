// Which notes go before a message. The first turn of an agent in a thread gets its standing notes (the owner's and
// its own, newest first) plus what matches the message; later turns get only matches not shown yet in this thread.
// Shown notes stay in the model log, so the prefix never changes; once the turn that showed the standing notes falls
// out of the model's view (history budget), they are offered again.
import type { Memory, Thread } from "@apx/protocol";
import { canUseChatMemory } from "../domain/chat-access.ts";
import { canSee, NOTEBOOK_TARGET, sharedWords } from "../domain/memories.ts";
import type { Store } from "../domain/store.ts";
import type { ThreadContext } from "../domain/threads.ts";
import { hookLine, NOTES_WRAP, notesText } from "../tools/memory.ts";
import type { NoteSearch } from "./memory-index.ts";

const STANDING = 8;
const MATCHES = 5;
/** The index of the agent's own notes: one hook line each, within this many characters (rules/PROMPT_SIZE.md). */
export const INDEX_CHARS = 2000;
const INDEX_HEADER = "[your notes index: one line each; recall its words for the whole note]";
/** Ids remembered as shown, per agent: older ones may be shown again (they left the context long ago). */
const SHOWN_CAP = 200;
/** A global note comes into a delegated turn only when it shares this many distinctive words with the task. */
const GLOBAL_SHARED_WORDS = 2;
/**
 * Closes the notes on a turn where the owner is speaking: a note that disagrees with them is said and asked about, never
 * obeyed in silence. It rides with the notes because Codex and ACP agents get no APX system prompt
 * (DECISIONS.md#d-305).
 */
export const CONFLICT_NOTE =
  'If a note here says otherwise than the owner asks now: do as asked if allowed, name that note in one line and ask if it is just this time or always. Only their own "always" changes it: rewrite it with remember and its id; a note by the owner they edit themselves.';

/** The turn's memory block: notes, then chat fragments, then CONFLICT_NOTE when there are notes and the owner speaks. */
export function memoryText(notes: string | undefined, chats: string | undefined, ownerSpeaks: boolean): string {
  return [notes, chats, notes && ownerSpeaks ? CONFLICT_NOTE : ""].filter(Boolean).join("\n");
}

/** True when the note shares enough distinctive words with the task. */
const relatedToTask = (note: Memory, task: string) => sharedWords(note.text, task) >= GLOBAL_SHARED_WORDS;

/**
 * `from`: the oldest model log seq still in the model's view. `delegated`: a helper's turn or a task's chat, about its task:
 * no standing global notes, and a global match only when it shares words with the task. `project`: only that project's
 * notes (a consult for a contact, DECISIONS.md#d-269).
 * Returns the block and, when something changed, the bookkeeping to store once the input's seq is known.
 */
export async function recallFor(
  store: Store,
  search: (o: NoteSearch) => Promise<Memory[]>,
  agentId: string,
  thread: Pick<Thread, "project_id"> & { id?: string },
  text: string,
  ctx: ThreadContext,
  from: number,
  delegated: boolean | "project" = false,
): Promise<{ text?: string | undefined; shown?: ((at: number) => ThreadContext) | undefined }> {
  const all = ctx.memory_shown ?? {};
  const since = ctx.memory_since ?? {};
  const stale = since[agentId] !== undefined && (since[agentId] as number) < from;
  const before = stale ? undefined : all[agentId];
  const versions = ctx.memory_versions ?? {};
  const seen = new Set((before ?? []).filter((id) => versions[id] === (store.memories.get(id)?.revision ?? 1)));
  const view = { agent_id: agentId, project_id: thread.project_id };
  const notes: Memory[] = [];
  const add = (list: Memory[]) => {
    for (const m of list)
      if (!seen.has(m.id) && canUseChatMemory(store, thread, m)) {
        seen.add(m.id);
        notes.push(m);
      }
  };
  if (text.trim()) {
    const found = await search({
      view,
      query: text.slice(0, 2000),
      exclude: [...seen],
      limit: delegated ? MATCHES * 3 : MATCHES,
    });
    // What came over from v1 is mostly old session reports that share a code task's words: recall reaches it.
    const forTask = (m: Memory) => m.scope !== "global" || (m.source !== "imported" && relatedToTask(m, text));
    const inProject = (m: Memory) => m.scope === "project" && m.project_id === thread.project_id;
    add(
      delegated === "project" ? found.filter(inProject) : delegated ? found.filter(forTask).slice(0, MATCHES) : found,
    );
  }
  const matched = notes.length;
  if (!before) {
    // What came over from v1 is reached by search only: it may be stale, and nobody vouched for it since.
    const sources: Memory["source"][] = ["owner", "agent"];
    const global = (source: Memory["source"], limit: number) =>
      store.memories.list({ view, scope: "global", standing: true, sources: [source], limit });
    if (delegated && thread.project_id)
      add(store.memories.list({ view, scope: "project", project_id: thread.project_id, sources, limit: STANDING }));
    // A note about the owner saved with outside content is reached by search only too: a page must not get a line into
    // every chat, nor make each one count as outside content (DECISIONS.md#d-328). The owner's own go first: however
    // many notes agents save, they never push one of theirs out.
    else if (!delegated) {
      const own = global("owner", STANDING);
      add([...own, ...global("agent", STANDING - own.length)]);
    }
    if (delegated !== "project") add(store.memories.list({ view, scope: "agent", agent_id: agentId, limit: STANDING }));
  }
  // The owner's turns also get a hook per own note not shown yet in this thread, so a note phrased unlike the message
  // is still known to exist; later turns add only the new ones.
  // Later turns list only notes written or changed since the index was shown (by id and revision).
  const indexedBefore = new Set(before ? (ctx.memory_indexed?.[agentId] ?? []) : []);
  const indexedAt = before ? ctx.memory_indexed_at?.[agentId] : undefined;
  const hookId = (m: Memory) => `${m.id}:${m.revision ?? 1}`;
  const hooks = delegated
    ? []
    : store.memories
        .list({ view, scope: "agent", agent_id: agentId, limit: NOTEBOOK_TARGET })
        .filter(
          (m) =>
            !seen.has(m.id) &&
            !indexedBefore.has(hookId(m)) &&
            (!indexedAt || m.updated_at > indexedAt) &&
            canUseChatMemory(store, thread, m),
        );
  const snapshot = () => {
    const live = (list: Memory[]) =>
      list.flatMap((m) => {
        const n = store.memories.get(m.id);
        return n && !n.forgotten_at && canSee(view, n) && canUseChatMemory(store, thread, n) ? [n] : [];
      });
    const matches = notesText(live(notes.slice(0, matched)), matched ? 1800 : 2400);
    const profile = notesText(live(notes.slice(matched)), matches.ids.length ? 600 : 2400);
    // The cap holds with the envelopes too, when a hook needs one.
    const index = notesText(live(hooks), INDEX_CHARS - INDEX_HEADER.length - 1 - NOTES_WRAP, hookLine);
    return {
      text:
        [matches.text, profile.text, index.text ? `${INDEX_HEADER}\n${index.text}` : ""].filter(Boolean).join("\n") ||
        undefined,
      ids: [...matches.ids, ...profile.ids],
      indexed: index.ids.flatMap((id) => {
        const m = store.memories.get(id);
        return m ? [hookId(m)] : [];
      }),
    };
  };
  const block = snapshot();
  // The first turn records the agent even with nothing to show, so its standing notes are not looked up again.
  if (before && !block.ids.length && !block.indexed.length) return {};
  return {
    get text() {
      return snapshot().text;
    },
    shown: (at) => ({
      memory_shown: { ...all, [agentId]: [...new Set([...(before ?? []), ...snapshot().ids])].slice(-SHOWN_CAP) },
      memory_versions: {
        ...versions,
        ...Object.fromEntries(snapshot().ids.map((id) => [id, store.memories.get(id)?.revision ?? 1])),
      },
      memory_since: before ? since : { ...since, [agentId]: at },
      memory_indexed: {
        ...(ctx.memory_indexed ?? {}),
        [agentId]: [...new Set([...indexedBefore, ...snapshot().indexed])].slice(-SHOWN_CAP),
      },
      memory_indexed_at: { ...(ctx.memory_indexed_at ?? {}), [agentId]: new Date().toISOString() },
    }),
  };
}
