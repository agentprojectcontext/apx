import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskWorkEntry } from "@apx/protocol";
import { joinWork } from "./workPages.ts";

const line = (id: string, at: string, text = id): TaskWorkEntry => ({ id, at, kind: "said", by: "vera", text });

test("pages of a task's work join newest first, and a line read again is not twice", () => {
  const had = [line("c", "3", "going"), line("b", "2")];
  assert.deepEqual(
    joinWork(had, [line("a", "1")]).map((e) => e.id),
    ["c", "b", "a"],
  );
  assert.deepEqual(
    joinWork(had, [line("d", "4"), line("c", "3", "done")]).map((e) => e.text),
    ["d", "done", "b"],
  );
  // What shares an instant keeps the order it came in.
  assert.deepEqual(
    joinWork(had, [line("y", "1"), line("x", "1")]).map((e) => e.id),
    ["c", "b", "y", "x"],
  );
});
