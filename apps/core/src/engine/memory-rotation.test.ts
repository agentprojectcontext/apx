import assert from "node:assert/strict";
import test from "node:test";
import { taskCoordination } from "../domain/memory-content.ts";
import { dreamWindow } from "./memory-job.ts";

test("walk a large shelf, retaining recent corrections in every window", () => {
  for (const n of [0, 1, 40, 48, 49, 96, 369, 1000]) {
    const all = Array.from({ length: n }, (_, i) => ({ id: `entry_${i}` }));
    let cursor = "";
    const seen = new Set<string>();
    for (let i = 0; i < Math.max(1, Math.ceil((n - 24) / 24)); i++) {
      const { notes, next } = dreamWindow(all, cursor);
      cursor = next;
      assert.ok(notes.length <= 48);
      assert.equal(new Set(notes).size, notes.length);
      assert.deepEqual(notes.slice(0, 24), all.slice(0, 24));
      for (const m of notes) seen.add(m.id);
    }
    assert.equal(cursor, "");
    assert.equal(seen.size, n);
  }
});
test("adding a note does not reset the next window; deleted cursor restarts safely", () => {
  const all = Array.from({ length: 70 }, (_, i) => ({ id: `entry_${i}` }));
  const { next } = dreamWindow(all);
  assert.ok(next);
  const grown = [{ id: "new" }, ...all];
  assert.equal(dreamWindow(grown, next).notes.at(-1)?.id, next);
  assert.deepEqual(dreamWindow(grown, "gone"), dreamWindow(grown));
});
test("a specific checkout assignment belongs with its task, not the general branch policy", () => {
  assert.ok(taskCoordination("Task task_1234567890abcdef uses .worktrees/feature-setup"));
  assert.ok(taskCoordination("Para task_1234567890abcdef usar la rama fix/landing"));
  assert.ok(!taskCoordination("Always work in a separate worktree per task."));
  assert.ok(!taskCoordination("Decision in task_1234567890abcdef: retain offline mode."));
});
