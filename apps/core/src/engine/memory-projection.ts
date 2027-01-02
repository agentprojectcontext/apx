import type { MemorySettings } from "@apx/protocol";
import { memoryEligibleChat } from "../domain/chat-access.ts";
import { canSee } from "../domain/memories.ts";
import { memorySettings } from "../domain/memory-settings.ts";
import type { LogEntry, MemorySnapshot } from "../domain/model-log.ts";
import type { Store } from "../domain/store.ts";
import type { Epoch, EpochMemory } from "../domain/threads.ts";
import type { ChatItem } from "../providers/types.ts";
import { frameInput } from "./context.ts";

const HEADER = "[memory: notes saved earlier]\n";

export function snapshotOf(
  store: Store,
  content: string,
  block: string,
  agentId: string,
  projectId?: string,
): MemorySnapshot | undefined {
  if (!block) return;
  const start = content.indexOf(HEADER + block);
  if (start < 0) return;
  const ids = [...block.matchAll(/\[(mem_[a-z0-9]+)\]/g)].map((m) => m[1] as string);
  const sources = [...block.matchAll(/"message":"([^"]+)"/g)].map((m) => m[1] as string);
  return {
    start,
    length: HEADER.length + block.length + 1,
    agent_id: agentId,
    project_id: projectId,
    notes: ids.map((id) => ({ id, revision: store.memories.get(id)?.revision ?? 1 })),
    sources,
  };
}

/** The runs whose turns are in the projected model history, and the current one. */
export function windowRuns(entries: LogEntry[], from: number, currentRun: string): Set<string> {
  const runs = new Set([currentRun]);
  for (const entry of entries) if (entry.seq >= from && entry.run_id) runs.add(entry.run_id);
  return runs;
}

/** Avoid re-injecting original turns or source fragments that remain in the projected model history. */
export function visibleMemoryRuns(store: Store, entries: LogEntry[], from: number, currentRun: string): Set<string> {
  const runs = windowRuns(entries, from, currentRun);
  for (const entry of entries) {
    if (entry.seq < from) continue;
    const item = entry.item as ChatItem;
    const snapshot = entry.memory;
    if (!snapshot || typeof item.content !== "string" || !item.content.slice(snapshot.start).startsWith(HEADER))
      continue;
    for (const id of snapshot.sources) {
      const run = store.memorySources.runFor(id);
      if (run) runs.add(run);
    }
  }
  return runs;
}

/** Before dependency metadata existed, the APX header and run time identify stale injected notes. */
function legacySnapshot(
  store: Store,
  entry: LogEntry,
  agentId: string,
  projectId: string | undefined,
  unsafe: Set<string | undefined>,
): LogEntry {
  const item = entry.item as ChatItem;
  if (entry.memory || item.role !== "user" || !item.content.startsWith("[context:")) return entry;
  const start = item.content.indexOf(HEADER);
  if (start < 0) return entry;
  const run = entry.run_id ? store.runs.get(entry.run_id) : undefined;
  const suffix = run?.input?.origin ? `\n\n${frameInput(run.input.origin, run.input.text)}` : undefined;
  if (!suffix || !item.content.endsWith(suffix)) {
    unsafe.add(entry.run_id);
    return entry;
  }
  const end = item.content.length - suffix.length;
  if (start >= end) return entry;
  // Legacy notes can contain blank lines and APX-like headers; only the original input proves their boundary.
  const body = item.content.slice(start, end);
  const ids = [...body.matchAll(/\[(mem_[a-z0-9]+)\]/g)].map((m) => m[1] as string);
  if (!ids.length) {
    unsafe.add(entry.run_id);
    return entry;
  }
  const at = run?.started_at;
  return {
    ...entry,
    memory: {
      start,
      length: end - start + 1,
      agent_id: agentId,
      project_id: projectId,
      sources: [],
      notes: ids.map((id) => {
        const note = store.memories.get(id);
        return { id, revision: note && at && note.updated_at <= at ? (note.revision ?? 1) : 0 };
      }),
    },
  };
}

/** Whether a chat fragment shown to `agentId` may no longer be read there. Each message is looked up once. */
function staleSources(
  store: Store,
  agentId: string,
  projectId: string | undefined,
  excluded?: ReturnType<Store["memories"]["excluder"]>,
): (messageId: string) => boolean {
  const agent = store.agents.get(agentId);
  const known = new Map<string, boolean>();
  const check = (id: string): boolean => {
    const message = store.messages.get(id);
    const thread = message && store.threads.get(message.thread_id);
    if (
      !agent ||
      !message ||
      message.author.kind !== "user" ||
      !thread ||
      thread.project_id !== projectId ||
      !thread.agent_ids.includes(agentId) ||
      !memoryEligibleChat(store, thread)
    )
      return true;
    const run_id = store.memorySources.runFor(id);
    // Read only when a fragment gets this far: most summaries show none.
    excluded ??= store.memories.excluder({ agent_id: agentId, project_id: projectId });
    return (
      !run_id ||
      excluded(message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n"), { message_id: id, run_id })
    );
  };
  return (id) => {
    const stale = known.get(id) ?? check(id);
    known.set(id, stale);
    return stale;
  };
}

/** Whether notes shown to `agentId` in a chat of `projectId` may no longer be read there as they were shown. */
function notesStale(
  store: Store,
  shown: EpochMemory,
  agentId: string,
  projectId: string | undefined,
  settings: MemorySettings,
  sourceStale = staleSources(store, agentId, projectId),
): boolean {
  const view = { agent_id: agentId, project_id: projectId };
  return (
    settings.mode === "off" ||
    (settings.auto_recall === false && shown.sources.length > 0) ||
    shown.agent_id !== agentId ||
    shown.project_id !== projectId ||
    shown.notes.some((ref) => {
      const note = store.memories.get(ref.id);
      return !note || note.forgotten_at || note.revision !== ref.revision || !canSee(view, note);
    }) ||
    shown.sources.some(sourceStale)
  );
}

/** The notes and chat fragments the turns in `entries` still show, per agent: what a summary of them rests on. */
export function shownMemory(entries: LogEntry[], before: EpochMemory[] = []): EpochMemory[] {
  const by = new Map<string, EpochMemory>();
  const add = (m: EpochMemory) => {
    const key = `${m.agent_id}\n${m.project_id ?? ""}`;
    const kept = by.get(key) ?? { agent_id: m.agent_id, project_id: m.project_id, notes: [], sources: [] };
    for (const n of m.notes)
      if (!kept.notes.some((k) => k.id === n.id && k.revision === n.revision)) kept.notes.push(n);
    for (const id of m.sources) if (!kept.sources.includes(id)) kept.sources.push(id);
    by.set(key, kept);
  };
  for (const m of before) add(m);
  for (const entry of entries) {
    const item = entry.item as ChatItem;
    const snapshot = entry.memory;
    // A block memoryHistory already took out of the turn is not part of what gets summarized.
    if (snapshot && typeof item.content === "string" && item.content.slice(snapshot.start).startsWith(HEADER))
      add(snapshot);
  }
  return [...by.values()];
}

/**
 * Whether a chat's summary may hold what memory no longer allows: it was written from turns that showed a note since
 * changed, forgotten or out of reach, or from a turn of this chat the owner asked to forget. A summary written before
 * the notes behind it were kept counts as stale. See DECISIONS.md#d-314
 */
export function summaryStale(store: Store, threadId: string, epoch: Epoch): boolean {
  const thread = store.threads.get(threadId);
  if (!thread || !epoch.memory) return true;
  const settings = memorySettings(store);
  if (epoch.memory.some((m) => !thread.agent_ids.includes(m.agent_id))) return true;
  if (epoch.memory.some((m) => notesStale(store, m, m.agent_id, thread.project_id, settings))) return true;
  const here = (at: string | undefined, thread_id: string | undefined) =>
    thread_id === threadId && at !== undefined && at <= epoch.at;
  return thread.agent_ids.some((agent_id) =>
    store.memories.exclusions({ agent_id, project_id: thread.project_id }).some((x) => {
      const run = x.run_id ? store.runs.get(x.run_id) : undefined;
      if (here(run?.started_at, run?.thread_id)) return true;
      return (JSON.parse(x.evidence ?? "[]") as Array<{ message_id?: string }>).some((e) => {
        const message = e.message_id ? store.messages.get(e.message_id) : undefined;
        return here(message?.created_at, message?.thread_id);
      });
    }),
  );
}

/** Remove stale memory and derived replies; keep original owner input unless its source was forgotten. */
export function memoryHistory(store: Store, entries: LogEntry[], agentId: string, projectId?: string): LogEntry[] {
  const unsafe = new Set<string | undefined>();
  entries = entries.map((entry) => legacySnapshot(store, entry, agentId, projectId, unsafe));
  const view = { agent_id: agentId, project_id: projectId };
  const settings = memorySettings(store);
  const excluded = store.memories.exclusions(view);
  const forgotten = store.memories.excluder(view);
  const banned = new Set<string | undefined>([...unsafe, ...excluded.flatMap((e) => (e.run_id ? [e.run_id] : []))]);
  for (const entry of entries) {
    // A turn already left out needs no second look.
    if (!entry.run_id || banned.has(entry.run_id)) continue;
    const item = entry.item as ChatItem;
    const snapshot = entry.memory;
    const content =
      typeof item.content === "string" && snapshot
        ? item.content.slice(0, snapshot.start) + item.content.slice(snapshot.start + snapshot.length)
        : item.content;
    if (typeof content === "string" && forgotten(content)) banned.add(entry.run_id);
  }
  const stale = new Set<string>();
  const sourceStale = staleSources(store, agentId, projectId, forgotten);
  for (const entry of entries) {
    const snapshot = entry.memory;
    if (!snapshot || !entry.run_id || banned.has(entry.run_id)) continue;
    const invalid = notesStale(store, snapshot, agentId, projectId, settings, sourceStale);
    if (invalid) stale.add(entry.run_id);
  }
  return entries.flatMap((entry) => {
    if (banned.has(entry.run_id)) return [];
    if (!entry.run_id || !stale.has(entry.run_id)) return [entry];
    const item = entry.item as ChatItem;
    const snapshot = entry.memory;
    if (item.role !== "user" || !snapshot) return [];
    return [
      {
        ...entry,
        item: {
          ...item,
          content: item.content.slice(0, snapshot.start) + item.content.slice(snapshot.start + snapshot.length),
        },
      },
    ];
  });
}
