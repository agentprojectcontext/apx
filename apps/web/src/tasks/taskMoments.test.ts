import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task, TaskEvent, Thread } from "@apx/protocol";
import { taskMoment, waitingAsk } from "./taskMoments.ts";

const task = (t: Partial<Task>) =>
  ({ state: "open", status: "todo", proposed: false, awaits_owner: false, ...t }) as Task;
const ev = (op: TaskEvent["op"], at: string, data: Record<string, unknown> = {}, by = "owner"): TaskEvent => ({
  op,
  at,
  by,
  data,
});

test("an open task started when it first moved to doing or opened a session, whichever came first", () => {
  const events = [ev("create", "2026-12-19T09:00:00Z"), ev("move", "2026-12-19T10:30:00Z", { status: "doing" })];
  assert.deepEqual(taskMoment(task({}), events), { key: "started", at: "2026-12-19T10:30:00Z" });
  const session = { created_at: "2026-12-19T10:02:00Z" } as Thread;
  assert.deepEqual(taskMoment(task({}), events, [session]), { key: "started", at: "2026-12-19T10:02:00Z" });
  assert.deepEqual(taskMoment(task({}), events.slice(0, 1)), { key: "created", at: "2026-12-19T09:00:00Z" });
});

test("in review it shows when it was delivered; closed, when and how long it took", () => {
  const events = [
    ev("create", "2026-12-19T09:00:00Z"),
    ev("move", "2026-12-19T15:48:00Z", { status: "review" }, "vera"),
    ev("done", "2026-12-19T16:00:00Z"),
  ];
  assert.deepEqual(taskMoment(task({ status: "review" }), events.slice(0, 2)), {
    key: "delivered",
    at: "2026-12-19T15:48:00Z",
  });
  assert.deepEqual(taskMoment(task({ state: "done", status: "review" }), events), {
    key: "closed",
    at: "2026-12-19T16:00:00Z",
    took: 7 * 3_600_000,
  });
});

test("a proposal says who proposed it", () => {
  const events = [ev("create", "2026-12-19T16:42:00Z", { proposed: true }, "roby")];
  assert.deepEqual(taskMoment(task({ proposed: true, proposed_by: "roby" }), events), {
    key: "proposed",
    at: "2026-12-19T16:42:00Z",
    by: "roby",
  });
});

test("the waiting ask is the latest mark's words, gone once the mark is cleared", () => {
  const marked = [ev("update", "2026-12-19T12:00:00Z", { awaits_owner: true, note: "Cut it or split it?" }, "vera")];
  assert.deepEqual(waitingAsk(task({ awaits_owner: true }), marked), {
    at: "2026-12-19T12:00:00Z",
    text: "Cut it or split it?",
  });
  assert.equal(waitingAsk(task({ awaits_owner: false }), marked), undefined);
  const cleared = [...marked, ev("update", "2026-12-19T12:05:00Z", { awaits_owner: false })];
  assert.equal(waitingAsk(task({ awaits_owner: true }), cleared), undefined);
});
