import { sql as raw } from "kysely";
import { isToolCall } from "../providers/types.ts";
import { qb, type Sql } from "./sql.ts";

export type MemorySnapshot = {
  start: number;
  length: number;
  agent_id: string;
  project_id?: string | undefined;
  notes: Array<{ id: string; revision: number }>;
  sources: string[];
};
export type LogEntry = { seq: number; run_id: string | undefined; item: unknown; memory?: MemorySnapshot | undefined };

// A stored call list can hold null slots (sparse arrays serialize so) or entries a provider left half-built. Drop
// the unreadable ones when closing an interrupted turn and when replaying history, without rewriting the transcript.
function readItem(json: string): unknown {
  const item: unknown = JSON.parse(json);
  if (!item || typeof item !== "object" || !("role" in item) || item.role !== "assistant") return item;
  if (!("tool_calls" in item)) return item;
  const calls: unknown[] = Array.isArray(item.tool_calls) ? item.tool_calls : [];
  if (Array.isArray(item.tool_calls) && calls.every(isToolCall)) return item;
  const { tool_calls: _calls, ...rest } = item;
  const kept = calls.filter(isToolCall);
  return kept.length
    ? { ...rest, tool_calls: kept }
    : { ...rest, content: "content" in rest ? (rest.content ?? "") : "" };
}

export function modelLogRepo({ one, all, run }: Sql) {
  const log = {
    /** Replayable history, oldest first; report-only Email turns stay in forRun for inspection, not future context. */
    list(threadId: string, limit = 2000): LogEntry[] {
      const newest = qb
        .selectFrom("model_log")
        .selectAll()
        .where("thread_id", "=", threadId)
        .where("archived", "=", 0)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom("runs as r")
                .select("r.id")
                .whereRef("r.id", "=", "model_log.run_id")
                .where(raw<string>`json_extract(r.input, '$.origin.kind')`, "=", "mail")
                .where(raw<string>`json_extract(r.input, '$.origin.source')`, "=", "email"),
            ),
          ),
        )
        .orderBy("seq", "desc")
        .limit(limit);
      return all(qb.selectFrom(newest.as("l")).select(["seq", "run_id", "item", "memory_snapshot"]).orderBy("seq")).map(
        (r) => ({
          seq: Number(r.seq),
          run_id: r.run_id ? r.run_id : undefined,
          item: readItem(r.item),
          ...(r.memory_snapshot ? { memory: JSON.parse(r.memory_snapshot) as MemorySnapshot } : {}),
        }),
      );
    },
    forRun(runId: string): unknown[] {
      return all(qb.selectFrom("model_log").select("item").where("run_id", "=", runId).orderBy("seq")).map((r) =>
        readItem(r.item),
      );
    },
    /** Forgets what these runs logged and everything logged after them, so the model never sees it again. */
    dropRuns(threadId: string, runIds: string[]): void {
      const first = log.firstOf(threadId, runIds);
      if (first === undefined) return;
      run(qb.deleteFrom("model_log").where("thread_id", "=", threadId).where("seq", ">=", first));
    },
    /** The first seq these runs logged in the thread: where what they saw starts. */
    firstOf(threadId: string, runIds: string[]): number | undefined {
      if (!runIds.length) return undefined;
      const r = one(
        qb
          .selectFrom("model_log")
          .select((eb) => eb.fn.min("seq").as("seq"))
          .where("thread_id", "=", threadId)
          .where("run_id", "in", runIds),
      );
      return r?.seq == null ? undefined : Number(r.seq);
    },
    /** Copies a thread's log below `before` into another, same seqs, so a copied compaction epoch still points right. */
    copyInto(from: string, to: string, before = Number.POSITIVE_INFINITY): void {
      const rows = all(
        qb
          .selectFrom("model_log")
          .select(["seq", "run_id", "item", "memory_snapshot"])
          .where("thread_id", "=", from)
          .where("archived", "=", 0)
          .$if(Number.isFinite(before), (q) => q.where("seq", "<", before))
          .orderBy("seq"),
      );
      for (const r of rows)
        run(
          qb
            .insertInto("model_log")
            .values({ thread_id: to, seq: r.seq, item: r.item, run_id: r.run_id, memory_snapshot: r.memory_snapshot }),
        );
    },
    /** Appends items in order; returns the seq of the first one. */
    append(threadId: string, runId: string | undefined, items: unknown[], memory?: MemorySnapshot): number {
      const base = Number(
        one(
          qb
            .selectFrom("model_log")
            .select((eb) => eb.fn.coalesce(eb.fn.max("seq"), eb.lit(0)).as("m"))
            .where("thread_id", "=", threadId),
        )?.m ?? 0,
      );
      for (const [i, item] of items.entries())
        run(
          qb.insertInto("model_log").values({
            thread_id: threadId,
            seq: base + i + 1,
            item: JSON.stringify(item),
            run_id: runId ?? null,
            memory_snapshot: memory ? JSON.stringify(memory) : null,
          }),
        );
      return base + 1;
    },
  };
  return log;
}
