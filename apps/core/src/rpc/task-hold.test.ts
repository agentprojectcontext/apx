import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { continueTask } from "../engine/task-continue.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { waitFor } from "../testkit/platform.ts";

// The next turn works until it is stopped when `hold` is set; any other answers.
let hold = false;
// What the super-agent calls task_update with next.
let call: object | undefined;
const read: string[] = [];
const llm = scriptedLlm(async (req) => {
  read.push(String(req.messages.at(-1)?.content ?? ""));
  if (call) {
    const args = call;
    call = undefined;
    return callTool("c1", "task_update", args);
  }
  if (hold) {
    hold = false;
    await new Promise((_, stop) =>
      req.signal?.addEventListener("abort", () => stop(new Error("stopped")), { once: true }),
    );
  }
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

/** A task Vera has a chat for, idle or still working. */
async function given(description: string, working = false) {
  hold = working;
  const task = await env.client.call("tasks.create", {
    title: "Renew the Acme catalog",
    description,
    assignee: "vera",
  });
  const chat = await waitFor(() => store().threads.byTask(task.id)[0], "her chat");
  const run = await waitFor(() => store().runs.list(chat.id)[0], "her turn");
  if (working) await waitFor(() => store().runs.get(run.id)?.state === "working", "she is working");
  else await waitFor(() => Boolean(store().runs.get(run.id)?.ended_at), "she answered");
  store().tasks.change(task.id, { status: "doing" }, "vera");
  return { task, chat: chat.id, run: run.id };
}
const helperEnded = (thread: string, id: string) =>
  env.core.engine.admit({
    thread_id: thread,
    agent_id: "vera",
    trigger: "a2a_result",
    origin: {
      kind: "delegation_result",
      agent_id: "scout",
      name: "Scout",
      run_id: id,
      thread_id: "th_x",
      state: "completed",
    },
    text: `result ${id}`,
  });

test("stopping a task ends its turn, nothing wakes it, and going on runs what it kept", async () => {
  const t = await given("Check the photos", true);
  const r = await env.client.call("tasks.pause", { task: t.task.id, paused: true });
  assert.ok(r.task.paused_at);
  assert.equal(r.stopped, 1);
  const ended = await waitFor(() => {
    const run = store().runs.get(t.run);
    return run?.ended_at ? run : undefined;
  }, "the turn ends");
  assert.equal(ended.state, "canceled");
  assert.equal(continueTask(store(), env.core.engine.admit, { ...ended, state: "completed" }), undefined);
  assert.ok(!store().taskLanes.inProgress("", 1000).includes(t.task.id), "the stall watch leaves it alone");
  const kept = helperEnded(t.chat, "r_1");
  assert.equal(kept.state, "queued");
  const on = await env.client.call("tasks.pause", { task: t.task.id, paused: false });
  assert.equal(on.task.paused_at, undefined);
  await waitFor(() => store().runs.get(kept.id)?.state === "completed", "the kept result is read");
});

test("going on with nothing kept gives its agent a turn, and the owner's words there do too", async () => {
  const t = await given("Check the photos");
  await env.client.call("tasks.pause", { task: t.task.id, paused: true });
  const before = store().runs.list(t.chat).length;
  await env.client.call("tasks.pause", { task: t.task.id, paused: false });
  await waitFor(() => store().runs.list(t.chat).length > before, "a new turn");
  await env.settle(t.chat);
  assert.ok(read.some((words) => words.includes("Go on with this task")));
  await env.client.call("tasks.pause", { task: t.task.id, paused: true });
  const sent = await env.client.call("threads.send", { thread: t.chat, text: "go on, use the new photos" });
  await waitFor(() => Boolean(store().runs.get(sent.run.id)?.ended_at), "it answers");
  assert.equal(store().tasks.get(t.task.id)?.paused_at, undefined);
});

test("an agent stops a task and lets it go on when the owner tells it to", async () => {
  const t = await given("Publish the catalog");
  for (const paused of [true, false]) {
    call = { task: t.task.id, paused };
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Talk" });
    await env.client.call("threads.send", { thread: chat.id, text: "do what I said with that task" });
    await env.settle(chat.id);
    assert.equal(Boolean(store().tasks.get(t.task.id)?.paused_at), paused);
  }
});

test("only the owner stops a task: not an agent on its own, an app or the task's own chat", async () => {
  const t = await given("Write the texts");
  const ctx = {
    role: "operator" as const,
    actor: "agent" as const,
    transport: "internal" as const,
    session: undefined,
    log: createLog("test", true),
  };
  const run = store().runs.list(t.chat)[0]?.id ?? "";
  const loose = store().threads.create({ kind: "loose", title: "Other", agent_ids: ["scout"] });
  const alone = helperEnded(loose.id, "r_2");
  for (const [who, agent] of [
    ["alone", { id: "vera", thread_id: loose.id, run_id: alone.id }],
    ["own chat", { id: "vera", thread_id: t.chat, run_id: run }],
  ] as const) {
    const r = await env.core.dispatch("tasks.pause", { task: t.task.id, paused: true }, { ...ctx, agent }, `p-${who}`);
    assert.equal(r.ok, false, who);
  }
  const app = { ...ctx, client: { id: "c_1", name: "App", scopes: ["chat" as const] } };
  assert.equal((await env.core.dispatch("tasks.pause", { task: t.task.id, paused: true }, app, "p-app")).ok, false);
  assert.equal((await env.core.dispatch("tasks.restore", { task: t.task.id }, app, "r-app")).ok, false);
  assert.equal(store().tasks.get(t.task.id)?.paused_at, undefined);
});

test("deleting stops what runs and hides the task everywhere; bringing it back leaves it stopped", async () => {
  const t = await given("Check the photos", true);
  await env.client.call("tasks.delete", { task: t.task.id });
  assert.equal(store().runs.get(t.run)?.state, "canceled");
  assert.ok(!(await env.client.call("tasks.list", {})).tasks.some((x) => x.id === t.task.id));
  await assert.rejects(env.client.call("tasks.get", { task: t.task.id }), /unavailable/);
  assert.equal(store().threads.get(t.chat)?.archived, true);
  await assert.rejects(env.client.call("threads.send", { thread: t.chat, text: "go on" }), /deleted/);
  assert.throws(() => helperEnded(t.chat, "r_3"), /deleted/);
  const back = await env.client.call("tasks.restore", { task: t.task.id });
  assert.ok(back.paused_at, "it does not start on its own");
  assert.equal(store().threads.get(t.chat)?.archived, undefined);
  await assert.rejects(env.client.call("tasks.restore", { task: t.task.id }), /brought back/);
});
