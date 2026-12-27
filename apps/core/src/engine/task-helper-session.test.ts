import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { seed } from "../domain/seed.ts";
import { createStore, type Store } from "../domain/store.ts";
import { designateTaskSession } from "../domain/task-session.ts";
import { tempDir } from "../testkit/platform.ts";
import type { AdmitFn } from "./engine.ts";
import { continueTask } from "./task-continue.ts";
import { reviveStalled, STALL_AFTER_MS } from "./task-stall.ts";

// The agent works its task in one chat and asked an engine's session of its own (Claude Code) for a review on it.
const agent = "superagent";
const dir = tempDir("apx-task-helper-");
let db: ReturnType<typeof openDb>;
let store: Store;

before(() => {
  db = openDb(dir.path);
  store = createStore(db, createBus());
  seed(store);
});
after(async () => {
  db.close();
  await dir.remove();
});

function reviewed() {
  const root = store.threads.create({ kind: "task", title: "Ship it", agent_ids: [] });
  const task = store.tasks.create({
    title: root.title,
    thread_id: root.id,
    assignee: agent,
    by: "owner",
    status: "doing",
  });
  const work = store.threads.create({ kind: "loose", title: root.title, task_id: task.id, agent_ids: [agent] });
  designateTaskSession(store, task, work.id);
  const review = store.threads.create({
    kind: "code",
    engine: "claude",
    title: "Independent review",
    agent_ids: [agent],
    parent_id: work.id,
  });
  assert.equal(review.task_id, task.id);
  return { task, work, review };
}

const turn = (thread: string) => {
  const run = store.runs.create({
    thread_id: thread,
    agent_id: agent,
    trigger: "a2a",
    input: { origin: { kind: "go_on", mode: "reset" }, text: "x" },
    deadline_at: "2099-01-01T00:00:00.000Z",
  });
  return store.runs.setState(store.runs.setState(run, "working"), "completed");
};

function admissions() {
  const to: string[] = [];
  const admit = ((r: { thread_id: string }) => {
    to.push(r.thread_id);
    return undefined;
  }) as unknown as AdmitFn;
  return { to, admit };
}

test("a review that ends in an engine's session does not make that session go on with the task", () => {
  const { work, review } = reviewed();
  turn(work.id);
  const { to, admit } = admissions();
  assert.equal(continueTask(store, admit, turn(review.id)), undefined);
  assert.deepEqual(to, []);
});

test("a task that stops is picked up in the chat that works it, never in the session that helped", () => {
  const { task, work, review } = reviewed();
  turn(work.id);
  turn(review.id);
  const { to, admit } = admissions();
  reviveStalled(store, admit, new Date(Date.now() + STALL_AFTER_MS + 60_000));
  assert.ok(to.includes(work.id));
  assert.ok(!to.includes(review.id));
  assert.equal(store.tasks.get(task.id)?.awaits_owner ?? false, false);
});

test("a task still being worked is not told as stopped because its helper's session is quiet", () => {
  const { work, review } = reviewed();
  turn(review.id);
  const run = store.runs.create({
    thread_id: work.id,
    agent_id: agent,
    trigger: "system",
    input: { origin: { kind: "go_on", mode: "reset" }, text: "x" },
    deadline_at: "2099-01-01T00:00:00.000Z",
  });
  store.runs.setState(run, "working");
  const { to, admit } = admissions();
  reviveStalled(store, admit, new Date(Date.now() + STALL_AFTER_MS + 60_000));
  assert.ok(!to.includes(work.id) && !to.includes(review.id));
});
