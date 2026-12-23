// A task's stages, its line on where it stands and its icon (DECISIONS.md#d-326). Only adds: a task keeps its `plan`,
// so `undoTaskStages` gives the store back to the version before without losing it.
import type { DatabaseSync } from "node:sqlite";
import { TASK_HOLD, TASK_HOLD_UNDO } from "./migrations-task-hold.ts";

export const TASK_STAGES = `
  CREATE TABLE task_stages (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    pos INTEGER NOT NULL,
    title TEXT NOT NULL,
    note TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending', 'doing', 'done')),
    evidence TEXT NOT NULL DEFAULT '[]',
    by TEXT NOT NULL,
    run_id TEXT,
    updated_at TEXT,
    done_at TEXT,
    removed_at TEXT
  );
  CREATE INDEX task_stages_task ON task_stages(task_id, pos);
  ALTER TABLE tasks ADD COLUMN summary TEXT;
  ALTER TABLE tasks ADD COLUMN icon TEXT;
`;

/** Takes the migrations of D-326 back off a store where they are the last ones applied; `version` is the store's. */
export function undoTaskStages(db: DatabaseSync, migrations: readonly string[], version: number): number {
  const held = migrations[version - 1] === TASK_HOLD;
  const before = version - (held ? 2 : 1);
  if (migrations[before] !== TASK_STAGES)
    throw new Error("Task stages are not the last change to this database: it cannot go back. No data was changed.");
  db.exec("BEGIN");
  try {
    if (held) db.exec(TASK_HOLD_UNDO);
    db.exec(`DROP TABLE task_stages; ALTER TABLE tasks DROP COLUMN summary; ALTER TABLE tasks DROP COLUMN icon;`);
    db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(before));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return before;
}
