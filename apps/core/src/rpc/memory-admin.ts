import { memoryEligibleChat } from "../domain/chat-access.ts";
import { forgetAllowance, NOTEBOOK_TARGET, shelfNotes } from "../domain/memories.ts";
import { retirementKey } from "../domain/memory-evidence.ts";
import { bumpMemoryGeneration, memorySettings, saveMemorySettings } from "../domain/memory-settings.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import type { MemoryIndex } from "../engine/memory-index.ts";
import type { MemoryMaintenance } from "../engine/memory-maintenance.ts";
import { summaryStale } from "../engine/memory-projection.ts";
import { badRequest, errorMessage, unauthorized, unavailable } from "../errors.ts";
import type { Handlers } from "./router.ts";

/**
 * After a memory change: drops the summaries that rest on what changed (a note they were written from, a turn the
 * owner asked to forget) and leaves every other chat's alone. Call it once the change is stored.
 */
export function invalidateMemorySummaries(store: Store): void {
  bumpMemoryGeneration(store);
  for (const thread of store.threads.list({ include_archived: true, include_subthreads: true, limit: null })) {
    const epoch = store.threads.context(thread.id).compaction;
    if (epoch && summaryStale(store, thread.id, epoch))
      store.threads.mergeContext(thread.id, {
        compaction: undefined,
        memory_shown: undefined,
        memory_versions: undefined,
      });
  }
}

export function memoryAdminHandlers(store: Store, index: MemoryIndex, maintenance?: MemoryMaintenance) {
  return {
    "memory.settings": () => {
      const embedder = index.engine();
      return { ...memorySettings(store), ...store.memories.counts(index.model()), ...(embedder ? { embedder } : {}) };
    },
    "memory.set_settings": (s) => {
      const previous = memorySettings(store);
      const saved = saveMemorySettings(store, s);
      if (previous.mode !== saved.mode || (previous.auto_recall !== false && saved.auto_recall === false))
        invalidateMemorySummaries(store);
      index.schedule();
      return saved;
    },
    "memory.reindex": async () => {
      try {
        return { ...(await index.index()), ...(index.model() ? { engine: index.model() } : {}) };
      } catch (error) {
        throw unavailable(errorMessage(error, 300));
      }
    },
    "memory.status": () => ({ jobs: store.memoryWork.recent() }),
    "memory.maintenance": async ({ backfill, dream }) =>
      maintenance ? maintenance.maintain(backfill, dream) : { queued: 0, jobs: [] },
    "memory.history": ({ id }) => ({ versions: store.memories.history(id) }),
    "memory.undo": ({ id, revision, expected_revision }) => {
      const current = store.memories.get(id);
      if (expected_revision !== undefined && current?.revision !== expected_revision)
        throw badRequest("memory changed; reload before undoing");
      const note = store.memories.undo(id, revision);
      if (!note) throw badRequest("memory changed or revision unavailable");
      invalidateMemorySummaries(store);
      index.schedule();
      return note;
    },
    "memory.consolidate": ({ notes, shelf = "notebook" }, ctx) => {
      const thread = ctx.agent && store.threads.get(ctx.agent.thread_id);
      if (
        !ctx.agent ||
        !store.agents.list().some((a) => a.id === ctx.agent?.id) ||
        !thread ||
        !memoryEligibleChat(store, thread)
      )
        throw unauthorized("private agent context required");
      const view = { agent_id: ctx.agent.id, project_id: thread.project_id };
      const merged = store.memories.consolidate(notes, view, shelf);
      if (merged) index.schedule();
      return { merged };
    },
    "memory.tidy": ({ retire = [], redate = [], shelf = "notebook" }, ctx) => {
      const thread = ctx.agent && store.threads.get(ctx.agent.thread_id);
      if (
        !ctx.agent ||
        !store.agents.list().some((a) => a.id === ctx.agent?.id) ||
        !thread ||
        !memoryEligibleChat(store, thread)
      )
        throw unauthorized("private agent context required");
      const view = { agent_id: ctx.agent.id, project_id: thread.project_id };
      const live = shelfNotes(store.memories, view, shelf).length;
      // The share is counted per day, so repeated calls cannot add up past it; every agent shares a place's.
      const key = `memory_forgets:${shelf === "shared" ? "shared" : view.agent_id}:${view.project_id ?? ""}`;
      const today = new Date().toISOString().slice(0, 10);
      const spent = JSON.parse(store.settings.get(key) ?? "{}") as { day?: string; n?: number };
      const used = spent.day === today ? (spent.n ?? 0) : 0;
      const allowed = forgetAllowance(live + used) - used;
      if (retire.length > allowed)
        throw badRequest(`a pass may forget at most ${Math.max(0, allowed)} more of ${live} notes today`);
      // Stale notes go only when the notebook outgrew its target; a correction retires what it supersedes anytime.
      const retired = retire.filter((r) => {
        const old = store.memories.get(r.id);
        const replacement = r.by ? store.memories.get(r.by) : undefined;
        const reviewed = !!old && !!ctx.memoryReviewed?.includes(retirementKey(old, replacement));
        return (r.by || live > NOTEBOOK_TARGET) && store.memories.retire(r, view, reviewed, shelf);
      }).length;
      if (retired) store.settings.set(key, JSON.stringify({ day: today, n: used + retired }));
      const zone = ownerTimeZone(store);
      const redated = redate.filter((r) => {
        const note = store.memories.get(r.id);
        // A synthesis can join sources from different local days. Never guess which source supplied a relative day.
        const dates = note?.evidence?.map((e) => store.messages.get(e.message_id)?.created_at) ?? [];
        if (dates.some((at) => !at)) return false;
        const days = new Set(
          (dates.length ? dates : [note?.updated_at ?? new Date().toISOString()]).map((at) =>
            new Date(at as string).toLocaleDateString("en-CA", zone ? { timeZone: zone } : {}),
          ),
        );
        const day = days.size === 1 ? [...days][0] : undefined;
        return !!day && !!store.memories.redate(r, view, day, shelf);
      }).length;
      if (retired || redated) {
        invalidateMemorySummaries(store);
        index.schedule();
      }
      return { retired, redated };
    },
  } satisfies Partial<Handlers>;
}
