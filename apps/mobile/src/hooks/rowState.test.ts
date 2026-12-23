import assert from "node:assert/strict";
import { test } from "node:test";
import { rowState } from "./rowState.ts";
import type { Task } from "./useWorkspace";

const state = (task: Partial<Task>, runs: Partial<Record<"busy" | "waiting" | "failed", boolean>> = {}) =>
  rowState("task", {
    task: { state: "open", status: "todo", awaits_owner: false, ...task } as Task,
    busy: false,
    waiting: false,
    failed: false,
    ...runs,
  }).label;

test("an archived task's row says where it stands: closed first, then what waits on the owner, then its runs", () => {
  assert.equal(state({ state: "done" }, { busy: true }), "stateDone");
  assert.equal(state({ state: "dropped" }), "stateDropped");
  assert.equal(state({ awaits_owner: true }, { busy: true }), "waitsForYou");
  assert.equal(state({}, { waiting: true, failed: true }), "waitsForYou");
  assert.equal(state({}, { busy: true, failed: true }), "stateRunning");
  assert.equal(state({}, { failed: true }), "inboxFailed");
  assert.equal(state({}), "statePending");
});
