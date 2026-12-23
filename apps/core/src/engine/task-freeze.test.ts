// A task that waits for the owner is frozen: no waker starts its agent, what came meanwhile runs once the owner acts,
// and a task its stuck limit paused takes only new results (DECISIONS.md#d-310).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Origin, RunRecord } from "../domain/runs.ts";
import { waitFor } from "../testkit/platform.ts";
import { taskWords } from "../testkit/task-words.ts";
import type { Admit } from "./engine.ts";
import { continueTask } from "./task-continue.ts";
import { freezeOf } from "./task-freeze.ts";
import { reviveStalled, STALL_AFTER_MS } from "./task-stall.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

/** What each turn of the agent read last, in order. */
const read: string[] = [];
const llm = scriptedLlm((req) => {
  read.push(String(req.messages.at(-1)?.content ?? ""));
  return say("ok");
});

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const store = () => env.core.store;
const admit = (a: Admit) => env.core.engine.admit(a);
const ended = (id: string) => Boolean(store().runs.get(id)?.ended_at);

/** A task Vera worked on and then marked as waiting for the owner; returns it and her chat. */
async function waitingTask(title: string) {
  const task = await env.client.call("tasks.create", { title, description: title, assignee: "vera" });
  const chat = await waitFor(() => store().threads.byTask(task.id)[0], "vera's chat for the task", { ms: 10_000 });
  await waitFor(
    () =>
      store()
        .runs.list(chat.id)
        .every((r) => r.ended_at),
    "her first turn ends",
    { ms: 10_000 },
  );
  store().tasks.change(task.id, { status: "doing", awaits_owner: true }, "vera");
  return { task, chat: chat.id };
}

/** A turn some waker asks for in this chat. */
const wake = (chat: string, trigger: Admit["trigger"], origin: Origin, text = "wake"): RunRecord =>
  admit({ thread_id: chat, agent_id: "vera", trigger, origin, text });

const result = (run: string): Origin => ({
  kind: "delegation_result",
  agent_id: "scout",
  name: "Scout",
  thread_id: "t_helper",
  run_id: run,
  state: "completed",
});

test("no waker starts the agent of a task waiting for the owner: nudges end unrun, the rest is kept", async () => {
  const { task, chat } = await waitingTask("Sign the Android build");
  const calls = llm.calls.length;
  const chain = store().runs.list(chat)[0]?.id ?? "";
  const wakers: Array<[Admit["trigger"], Origin, "kept" | "dropped"]> = [
    ["system", { kind: "stalled_task", task_id: task.id, title: task.title }, "dropped"],
    ["system", { kind: "task_continue", task_id: task.id, title: task.title, part: 2 }, "dropped"],
    ["system", { kind: "plan_continue", from_run: chain }, "dropped"],
    ["a2a_result", result("r_one"), "kept"],
    [
      "a2a_result",
      { kind: "task_result", task_id: "task_x", title: "Sub", state: "done", agent_id: "scout", name: "Scout" },
      "kept",
    ],
    ["system", { kind: "job", job_id: "j1", command: "gradle", state: "completed", exit_code: 0 }, "kept"],
    ["routine", { kind: "routine", id: "rt1", name: "Morning check" }, "kept"],
    ["system", { kind: "mail", count: 1 }, "kept"],
    // Another agent's words from a turn nobody asked for: the owner did not tell it to go on.
    ["a2a", { kind: "agent", id: "roby", name: "Roby", thread_id: chat, run_id: chain, on_task: task.id }, "kept"],
  ];
  for (const [trigger, origin, want] of wakers) {
    const run = wake(chat, trigger, origin);
    assert.equal(run.state, want === "kept" ? "queued" : "canceled", origin.kind);
  }
  // Every start admit queued has had its turn to run.
  await new Promise((r) => setImmediate(r));
  assert.equal(llm.calls.length, calls, "no turn ran");
  assert.ok(
    store()
      .runs.list(chat)
      .every((r) => r.state !== "working" && r.state !== "submitted"),
  );
  assert.equal(store().threads.context(task.thread_id).frozen_runs?.length, 6);
  // The office clock's own checks leave it alone too, whenever they look.
  const later = new Date(Date.now() + STALL_AFTER_MS + 60_000);
  assert.equal(reviveStalled(store(), admit, later).revived, 0);
  const last = store()
    .runs.list(chat)
    .find((r) => r.ended_at && r.state === "completed");
  assert.ok(last);
  assert.equal(continueTask(store(), admit, last), undefined);
});

test("the owner writing on a frozen task runs what it kept first, then their words", async () => {
  const { task, chat } = await waitingTask("Upload to the Play console");
  const kept = wake(chat, "a2a_result", result("r_two"), "Scout: the signed bundle is ready");
  assert.equal(kept.state, "queued");
  read.length = 0;
  const sent = await taskWords(env, { thread: chat, text: "I signed it, go on" });
  await waitFor(() => ended(kept.id) && ended(sent.run.id), "both turns end", { ms: 10_000 });
  assert.equal(store().runs.get(kept.id)?.state, "completed");
  const at = (id: string) => store().runs.get(id)?.started_at ?? "";
  assert.ok(at(kept.id) <= at(sent.run.id), "the kept result is read before the owner's words");
  assert.equal(store().threads.context(task.thread_id).frozen_runs?.length, 0);
});

test("clearing the wait lets kept turns run; closing or deleting the task drops them", async () => {
  const one = await waitingTask("Grant the store listing");
  const kept = wake(one.chat, "a2a_result", result("r_three"));
  await env.client.call("tasks.update", { task: one.task.id, awaits_owner: false });
  await waitFor(() => ended(kept.id), "the kept turn runs", { ms: 10_000 });
  assert.equal(store().runs.get(kept.id)?.state, "completed");

  const two = await waitingTask("Pick the app icon");
  const dropped = wake(two.chat, "a2a_result", result("r_four"));
  await env.client.call("tasks.close", { task: two.task.id, state: "dropped" });
  assert.equal(store().runs.get(dropped.id)?.state, "canceled");

  const three = await waitingTask("Name the release");
  wake(three.chat, "a2a_result", result("r_five"));
  await env.client.call("tasks.delete", { task: three.task.id });
  assert.equal(store().tasks.get(three.task.id), undefined, "held turns do not keep the task from being deleted");
});

test("an agent clearing its own wait lets its kept turns run once nothing holds the task", async () => {
  const { task, chat } = await waitingTask("Check the device logs");
  const kept = wake(chat, "system", {
    kind: "job",
    job_id: "j2",
    command: "adb logcat",
    state: "completed",
    exit_code: 0,
  });
  store().tasks.change(task.id, { awaits_owner: false }, "vera");
  assert.equal(env.core.engine.thawTask(task.id, false), 1);
  await waitFor(() => ended(kept.id), "the kept turn runs", { ms: 10_000 });
});

test("a task its stuck limit paused takes new results, keeps other wakes and drops nudges until the owner acts", async () => {
  const limits = await env.client.call("agents.limits", {});
  await env.client.call("agents.set_limits", { stuck: { runs: 1, tokens: 0 } });
  try {
    const task = await env.client.call("tasks.create", { title: "Ship 2.20", description: "Ship", assignee: "vera" });
    const chat = await waitFor(() => store().threads.byTask(task.id)[0]?.id, "vera's chat", { ms: 10_000 });
    await waitFor(
      () =>
        store()
          .runs.list(chat)
          .every((r) => r.ended_at),
      "her first turn ends",
      { ms: 10_000 },
    );
    // One unattended turn with no step done: the task is past its limit.
    const first = wake(chat, "a2a_result", result("r_six"));
    await waitFor(() => ended(first.id), "the result turn ends", { ms: 10_000 });
    const chain = first.id;
    const nudge = { kind: "stalled_task", task_id: task.id, title: task.title } as const;
    const message: Origin = { kind: "agent", id: "roby", name: "Roby", thread_id: chat, run_id: chain };
    assert.equal(freezeOf(store(), { thread_id: chat, trigger: "system", origin: nudge }), "drop");
    assert.equal(freezeOf(store(), { thread_id: chat, trigger: "a2a", origin: message }), "keep");
    assert.equal(freezeOf(store(), { thread_id: chat, trigger: "a2a_result", origin: result("r_seven") }), undefined);
    const stalled = wake(chat, "system", nudge);
    assert.equal(stalled.state, "canceled", "a paused task is not woken to go on");
    const kept = wake(chat, "a2a", message, "Roby: keep going");
    assert.equal(kept.state, "queued");
    const fresh = wake(chat, "a2a_result", result("r_eight"), "Scout: found the cause");
    await waitFor(() => ended(fresh.id), "a new result is read", { ms: 10_000 });
    assert.equal(store().runs.get(kept.id)?.state, "queued", "still paused: the message waits for the owner");
    const sent = await taskWords(env, { thread: chat, text: "go on" });
    await waitFor(() => ended(kept.id) && ended(sent.run.id), "the owner's go on runs what was kept", { ms: 10_000 });
  } finally {
    await env.client.call("agents.set_limits", { stuck: limits.stuck });
  }
});
