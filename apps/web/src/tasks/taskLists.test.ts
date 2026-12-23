import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "@apx/protocol";
import { splitLists } from "./taskLists.ts";

const task = (id: string, more: Partial<Task>): Task =>
  ({ id, title: id, state: "open", kind: "task", activity_at: "2026-01-01T00:00:00Z", ...more }) as Task;
const ids = (list: Task[]) => list.map((t) => t.id);

test("what waits for the owner goes first among the tasks, then the latest to move", () => {
  const { tasks } = splitLists([
    task("old", { list: "tasks", view: "working" }),
    task("new", { list: "tasks", view: "queued", activity_at: "2026-01-03T00:00:00Z" }),
    task("asks", { list: "tasks", view: "waiting" }),
  ]);
  assert.deepEqual(ids(tasks), ["asks", "new", "old"]);
});

test("ideas, errands and commitments are pending things, the ones with a date in its order", () => {
  const { tasks, pending, pendingCount } = splitLists([
    task("idea", { list: "ideas" }),
    task("undated", { list: "commitments" }),
    task("later", { list: "commitments", due_at: "2026-02-02T00:00:00Z" }),
    task("sooner", { list: "commitments", remind_at: "2026-02-01T00:00:00Z" }),
    task("errand", { list: "errands", kind: "errand" }),
  ]);
  assert.deepEqual([ids(tasks), pendingCount], [[], 5]);
  assert.deepEqual(ids(pending.commitments), ["sooner", "later", "undated"]);
  assert.deepEqual([ids(pending.ideas), ids(pending.errands)], [["idea"], ["errand"]]);
});

test("closed ones leave both halves, and one with no list from an older core goes by its kind", () => {
  const { tasks, pendingCount, closed } = splitLists([
    task("done", { list: "tasks", state: "done" }),
    task("bought", { kind: "errand", state: "done" }),
    task("legacy", {}),
  ]);
  assert.deepEqual([ids(tasks), pendingCount], [["legacy"], 0]);
  assert.deepEqual([ids(closed.tasks), ids(closed.pending)], [["done"], ["bought"]]);
});
