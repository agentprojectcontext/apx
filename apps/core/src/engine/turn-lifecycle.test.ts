// Turns that end outside their own loop still end: a crash in the failure handling, Stop on a run no turn is behind,
// and a boot that meets a record it cannot read. Rule 9: every run reaches a terminal state and frees its chat.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { waitFor } from "../testkit/wait.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const deadline = "2099-01-01T00:00:00Z";

test("a turn whose failure handling throws still ends failed and frees its chat for the next message", async () => {
  let broken = true;
  const llm = scriptedLlm(() => {
    if (broken) throw new Error("provider exploded");
    return say("Back to normal.");
  });
  const env = await startCore({ llm });
  const { store } = env.core;
  const forRun = store.modelLog.forRun;
  // Closing the turn's log is what failRun does last before marking the run: here it throws too.
  store.modelLog.forRun = (runId) => {
    if (broken) throw new Error("disk I/O error");
    return forRun(runId);
  };
  try {
    const { id: thread } = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread, text: "hello" });
    const first = await env.settle(thread);
    assert.equal(first.runs[0]?.state, "failed");
    assert.match(String(first.runs[0]?.error), /Could not finish/);
    assert.equal(store.threads.get(thread)?.state, "failed");

    broken = false;
    await env.client.call("threads.send", { thread, text: "again" });
    const second = await waitFor(async () => {
      const t = await env.client.call("threads.get", { thread });
      return t.runs.length === 2 && t.runs.every((r) => r.ended_at) ? t : undefined;
    }, "the second turn to end");
    assert.ok(second.runs.some((r) => r.state === "completed"));
  } finally {
    store.modelLog.forRun = forRun;
    await env.core.close();
    await env.cleanup();
  }
});

test("Stop closes a run no turn is behind and a chat stuck at work, and the chat can then be deleted", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const { store } = env.core;
  try {
    const ghost = store.threads.create({ kind: "loose", title: "Ghost", agent_ids: ["superagent"] });
    let run = store.runs.create({
      thread_id: ghost.id,
      agent_id: "superagent",
      trigger: "user",
      input: { origin: { kind: "user" }, text: "do it" },
      deadline_at: deadline,
    });
    run = store.runs.setState(run, "working");
    const msg = store.messages.add({
      thread_id: ghost.id,
      author: { kind: "agent", id: "superagent" },
      run_id: run.id,
      parts: [{ type: "tool", call_id: "k1", tool: "shell", title: "Ran a command", status: "running" }],
    });
    store.runs.patch(run, { message_id: msg.id });
    store.modelLog.append(ghost.id, run.id, [
      { role: "user", content: "do it" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "k1", type: "function", function: { name: "shell", arguments: "{}" } }],
      },
    ]);
    store.threads.patch(ghost.id, { state: "working" });

    await assert.rejects(env.client.call("threads.delete", { thread: ghost.id }), /stop it first/);
    assert.equal((await env.client.call("threads.cancel", { thread: ghost.id })).canceled, 1);
    assert.equal(store.runs.get(run.id)?.state, "canceled");
    assert.equal(store.threads.get(ghost.id)?.state, "canceled");
    const parts = store.messages.get(msg.id)?.parts ?? [];
    assert.ok(
      parts.some((p) => p.type === "tool" && p.status === "error"),
      "no spinner left",
    );
    assert.ok(parts.some((p) => p.type === "notice" && p.code === "run.canceled"));
    const log = JSON.stringify(store.modelLog.forRun(run.id));
    assert.match(log, /"tool_call_id":"k1"/);
    assert.deepEqual((await env.client.call("threads.delete", { thread: ghost.id })).deleted, [ghost.id]);

    // A chat marked at work with no run at all.
    const stuck = store.threads.create({ kind: "loose", title: "Stuck", agent_ids: ["superagent"] });
    store.threads.patch(stuck.id, { state: "working" });
    assert.equal((await env.client.call("threads.cancel", { thread: stuck.id })).canceled, 1);
    assert.equal(store.threads.get(stuck.id)?.state, "canceled");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a boot that meets an unreadable record closes it, recovers the rest and frees chats left at work", async () => {
  const first = await startCore({ llm: scriptedLlm(() => say("Picked back up.")) });
  const { store } = first.core;
  const seed = (title: string) => {
    const t = store.threads.create({ kind: "loose", title, agent_ids: ["superagent"] });
    const run = store.runs.setState(
      store.runs.create({
        thread_id: t.id,
        agent_id: "superagent",
        trigger: "user",
        input: { origin: { kind: "user" }, text: title },
        deadline_at: deadline,
      }),
      "working",
    );
    store.modelLog.append(t.id, run.id, [{ role: "user", content: title }]);
    store.threads.patch(t.id, { state: "working" });
    return { thread: t.id, run: run.id };
  };
  const bad = seed("Broken log");
  const good = seed("Fine");
  const stuck = store.threads.create({ kind: "loose", title: "Stuck", agent_ids: ["superagent"] });
  store.threads.patch(stuck.id, { state: "working" });
  await first.core.close();

  // What a half-written row leaves: the stored item is not JSON at all.
  const db = new DatabaseSync(path.join(first.home, "apx.db"));
  db.prepare("UPDATE model_log SET item = ? WHERE run_id = ?").run("{not json", bad.run);
  db.close();

  const second = await startCore({ llm: scriptedLlm(() => say("Picked back up.")), home: first.home });
  try {
    const s = second.core.store;
    assert.equal(s.runs.get(bad.run)?.state, "failed");
    assert.notEqual(s.threads.get(bad.thread)?.state, "working");
    assert.equal(s.runs.get(good.run)?.state, "failed");
    const resumed = await second.settle(good.thread);
    assert.ok(
      resumed.runs.some((r) => r.state === "completed"),
      "the readable run was picked back up",
    );
    assert.equal(s.threads.get(stuck.id)?.state, "idle");
    assert.ok((await second.client.call("threads.list", {})).threads.length);
  } finally {
    await second.core.close();
    await second.cleanup();
  }
});
