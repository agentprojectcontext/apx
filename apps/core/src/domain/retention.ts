// What store retention reads and rewrites: finished runs by how far they were trimmed, their steps' kept outputs and
// their model log rows. The rules of what may change live in engine/store-retention.ts. See DECISIONS.md#d-200
import { sql } from "kysely";
import { qb, type Sql } from "./sql.ts";

/** How far a finished run's stored copies were trimmed. */
export const TRIMMED = { none: 0, outputs: 1, stubbed: 2, compacted: 3 } as const;
export type Trimmed = (typeof TRIMMED)[keyof typeof TRIMMED];

export type LogRow = { seq: number; run_id: string | undefined; item: string };

/** Where a walk over finished runs stands: the last run it looked at. */
export type RunMark = { id: string; ended_at: string };

const REF = "read_output ref=";
// Literal predicates let SQLite prove these reads belong to the ordered partial indexes.
const FINISHED = sql<boolean>`state IN ('completed', 'failed', 'canceled')`;

// INDEXED BY keeps selection bounded even when planner estimates favor an unordered index.
export function retentionRepo({ one, all, run }: Sql) {
  return {
    /** Finished runs below `level`, the least trimmed and oldest end first. */
    due(level: Trimmed, limit: number): Array<{ id: string; thread_id: string; trimmed: number }> {
      return all({
        compile: () =>
          sql<{ id: string; thread_id: string; trimmed: number }>`
          SELECT id, thread_id, trimmed FROM runs INDEXED BY runs_retention_due
          WHERE trimmed < ${level} AND ended_at IS NOT NULL AND ${FINISHED}
          ORDER BY trimmed, ended_at LIMIT ${limit}
        `.compile(qb),
      });
    },
    /**
     * Finished runs not yet fully compacted that ended before `endedBefore`, by end then id, starting after `after`:
     * a walk over them goes on where the last page stopped.
     */
    compactable(
      endedBefore: string,
      limit: number,
      after?: RunMark,
    ): Array<RunMark & { thread_id: string; trimmed: number }> {
      const cursor = after ? sql`AND (ended_at, id) > (${after.ended_at}, ${after.id})` : sql``;
      return all({
        compile: () =>
          sql<RunMark & { thread_id: string; trimmed: number }>`
          SELECT id, thread_id, trimmed, ended_at FROM runs INDEXED BY runs_retention_compactable
          WHERE trimmed < 3 AND ended_at IS NOT NULL AND ended_at < ${endedBefore} AND ${FINISHED}
          ${cursor}
          ORDER BY ended_at, id LIMIT ${limit}
        `.compile(qb),
      }).map((r) => ({ ...r }));
    },
    mark(runId: string, level: Trimmed): void {
      run(qb.updateTable("runs").set({ trimmed: level }).where("id", "=", runId).where("trimmed", "<", level));
    },
    /** Steps of the run that still keep a whole output. */
    keptOutputs(runId: string): string[] {
      return all(qb.selectFrom("steps").select("id").where("run_id", "=", runId).where("output", "is not", null)).map(
        (r) => r.id,
      );
    },
    /** Step ids the run's logged tool results point read_output at: the outputs the model was told it may read. */
    referenced(runId: string): Set<string> {
      const rows = all(
        qb
          .selectFrom("model_log")
          .select("item")
          .where("run_id", "=", runId)
          .where((eb) => eb(eb.fn("instr", ["item", eb.val(REF)]), ">", 0)),
      );
      const ids = new Set<string>();
      for (const r of rows)
        for (const m of r.item.matchAll(/read_output ref=([A-Za-z0-9_]+)/g)) ids.add(m[1] as string);
      return ids;
    },
    dropOutputs(stepIds: string[]): number {
      if (!stepIds.length) return 0;
      return run(qb.updateTable("steps").set({ output: null }).where("id", "in", stepIds));
    },
    /** Each thread holding the run's log (its own, and forks that copied it) with the seq span it covers there. */
    spans(runId: string): Array<{ thread_id: string; first: number; last: number }> {
      return all(
        qb
          .selectFrom("model_log")
          .select((eb) => ["thread_id", eb.fn.min("seq").as("first"), eb.fn.max("seq").as("last")])
          .where("run_id", "=", runId)
          .groupBy("thread_id"),
      ).map((r) => ({ thread_id: r.thread_id, first: Number(r.first), last: Number(r.last) }));
    },
    /** The newest seq in a thread's log: its view changes only when this does (or its summary does). */
    lastSeq(threadId: string): number {
      const r = one(
        qb
          .selectFrom("model_log")
          .select((eb) => eb.fn.max("seq").as("seq"))
          .where("thread_id", "=", threadId),
      );
      return Number(r?.seq ?? 0);
    },
    /** A thread's log rows from `first` to `last`, as stored. */
    rows(threadId: string, first: number, last: number): LogRow[] {
      return all(
        qb
          .selectFrom("model_log")
          .select(["seq", "run_id", "item"])
          .where("thread_id", "=", threadId)
          .where("seq", ">=", first)
          .where("seq", "<=", last)
          .orderBy("seq"),
      ).map((r) => ({ seq: Number(r.seq), run_id: r.run_id ?? undefined, item: r.item }));
    },
    rewrite(threadId: string, seq: number, item: string): void {
      run(qb.updateTable("model_log").set({ item }).where("thread_id", "=", threadId).where("seq", "=", seq));
    },
    /** Whether the thread has a turn that is not finished, or one promised later: its log may be read or written soon. */
    live(threadId: string): boolean {
      return (
        !!one(
          qb
            .selectFrom("runs")
            .select("id")
            .where("thread_id", "=", threadId)
            .where("state", "in", ["queued", "submitted", "working", "input-required"])
            .limit(1),
        ) ||
        !!one(
          qb
            .selectFrom("chat_continuations")
            .select("id")
            .where("thread_id", "=", threadId)
            .where("state", "in", ["pending", "admitted"])
            .limit(1),
        )
      );
    },
  };
}
