import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task, TaskEvent, Thread } from "@apx/protocol";
import { taskDates, taskMoment } from "./taskMoments.ts";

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

test("a task's dates are only those it has, the next ones while it is open and its end once closed", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const at = { created_at: "2026-12-19T09:00:00Z", activity_at: "2026-12-20T11:00:00Z" };
  const later = task({ ...at, start_at: "2026-12-21T09:00:00Z", due_at: "2026-12-22T09:00:00Z" });
  assert.deepEqual(
    taskDates(later, [], [], now).map((d) => d.key),
    ["created", "starts", "moved", "due"],
  );
  const session = { created_at: "2026-12-19T10:02:00Z" } as Thread;
  const events = [ev("create", at.created_at), ev("done", "2026-12-20T10:00:00Z")];
  assert.deepEqual(
    taskDates(task({ ...at, state: "done", remind_at: "2026-12-21T09:00:00Z" }), events, [session], now),
    [
      { key: "created", at: "2026-12-19T09:00:00Z" },
      { key: "started", at: "2026-12-19T10:02:00Z" },
      { key: "ended", at: "2026-12-20T10:00:00Z" },
    ],
  );
});
