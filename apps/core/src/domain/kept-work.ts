// Turns a stopped or waiting task keeps until its owner lets it go on (engine/task-freeze.ts, DECISIONS.md#d-310). They
// are queued runs, not work under way: waiting does not end them, and stopping the task again does nothing.
import { sql as raw } from "kysely";
import { qb, type Sql } from "./sql.ts";

/** The title of the task that keeps each held run, by run id. */
export function keptWork({ all }: Sql): Map<string, string> {
  const held = raw<string | null>`json_extract(threads.context, '$.frozen_runs')`;
  const tasks = all(
    qb
      .selectFrom("tasks")
      .innerJoin("threads", "threads.id", "tasks.thread_id")
      .select(["tasks.title", held.as("runs")])
      .where("tasks.state", "=", "open")
      .where("tasks.deleted_at", "is", null)
      .where(held, "is not", null)
      .orderBy("tasks.id"),
  );
  return new Map(tasks.flatMap((t) => (JSON.parse(t.runs ?? "[]") as string[]).map((id) => [id, t.title])));
}
