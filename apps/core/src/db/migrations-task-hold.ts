// A task the owner stopped, and one they deleted but may still bring back (DECISIONS.md#d-326).
export const TASK_HOLD = `
  ALTER TABLE tasks ADD COLUMN paused_at TEXT;
  ALTER TABLE tasks ADD COLUMN deleted_at TEXT;
  CREATE INDEX tasks_deleted ON tasks(deleted_at) WHERE deleted_at IS NOT NULL;
`;

/** Taken back off, what was deleted stays put away: dropped, for the owner to find among the closed ones. */
export const TASK_HOLD_UNDO = `
  UPDATE tasks SET state = 'dropped' WHERE deleted_at IS NOT NULL;
  DROP INDEX tasks_deleted;
  ALTER TABLE tasks DROP COLUMN paused_at;
  ALTER TABLE tasks DROP COLUMN deleted_at;
`;
