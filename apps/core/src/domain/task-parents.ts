// The tasks above a task: which one it may hang from, and how deep it sits.
import type { Task } from "@apx/protocol";
import { badRequest } from "../errors.ts";
import type { Store } from "./store.ts";
import { type BoardScope, visibleTask } from "./tasks.ts";

/**
 * Regrouping keeps work in one project and cannot introduce an ancestry loop. Checked when a parent is set or the task
 * changes project, so a link older releases allowed never blocks other edits (DECISIONS.md#d-131).
 */
export function checkTaskParent(
  store: Store,
  task: Task | undefined,
  parent: string | null | undefined,
  project: string | undefined,
  scope: BoardScope | undefined,
): void {
  const moving = Boolean(task) && task?.project_id !== project;
  if (task && moving && store.tasks.list({ parent: task.id, limit: 1 }).length)
    throw badRequest("project: detach subtasks before moving their parent");
  const parentId = parent === undefined && moving ? task?.parent_id : parent;
  if (!parentId) return;
  const target = visibleTask(store, parentId, scope);
  if (target.project_id !== project) throw badRequest("parent: tasks must belong to the same project");
  const seen = new Set(task ? [task.id] : []);
  for (let up: Task | undefined = target; up; up = up.parent_id ? store.tasks.get(up.parent_id) : undefined) {
    if (seen.has(up.id)) throw badRequest("parent: a task cannot contain itself or its ancestors");
    seen.add(up.id);
  }
}

/** How many tasks sit above one placed under `parent`. */
export function taskDepth(store: Store, parent: string | undefined): number {
  let depth = 0;
  const seen = new Set<string>();
  for (let id = parent; id && !seen.has(id); id = store.tasks.get(id)?.parent_id, depth++) seen.add(id);
  return depth;
}
