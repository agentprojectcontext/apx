import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { taskWords } from "../testkit/task-words.ts";
import type { CallContext } from "./context.ts";

test("the designated main session does not change when newer sessions are linked", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Ready for your instruction.")) });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Main session",
      description: "Complete the request",
      assignee: "superagent",
    });
    const first = await env.client.call("tasks.get", { task: task.id });
    assert.ok(first.primary_session);
    await env.settle(first.primary_session.id);
    const other = env.core.store.threads.create({
      kind: "loose",
      title: "Another linked session",
      agent_ids: ["superagent"],
      task_id: task.id,
    });
    const detail = await env.client.call("tasks.get", { task: task.id });
    assert.equal(detail.primary_session?.id, first.primary_session.id);
    assert.ok(detail.sessions.some((s) => s.id === other.id));
    await taskWords(env, { thread: task.thread_id, text: "Continue in the main session" });
    await env.settle(first.primary_session.id);
    assert.equal(env.core.store.runs.list(other.id).length, 0);
    assert.ok(
      env.core.store.messages
        .list(first.primary_session.id, 30)
        .some((m) => m.parts.some((p) => p.type === "text" && p.text === "Continue in the main session")),
    );
    await env.client.call("tasks.update", { task: task.id, assignee: "vera" });
    const reassigned = await env.client.call("tasks.get", { task: task.id });
    assert.equal(reassigned.primary_session?.agent_ids[0], "vera");
    assert.ok(reassigned.primary_session);
    await env.settle(reassigned.primary_session.id);
    const stale: CallContext = {
      role: "operator",
      actor: "agent",
      transport: "internal",
      session: undefined,
      log: createLog("test", true),
      agent: { id: "superagent", thread_id: first.primary_session.id, run_id: "run_previous" },
    };
    const closed = await env.core.dispatch(
      "tasks.close",
      { task: task.id, state: "done" },
      stale,
      "previous-assignee-close",
    );
    assert.equal(closed.ok, false);
    assert.match(!closed.ok ? closed.error.message : "", /responsible agent/);
    assert.equal((await env.client.call("tasks.get", { task: task.id })).task.state, "open");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a helper can read its parent's task but cannot rewrite it or change its lifecycle", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Ready for your instruction.")) });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Responsible agent keeps ownership",
      description: "Complete the request",
      assignee: "superagent",
    });
    const initial = await env.client.call("tasks.get", { task: task.id });
    assert.ok(initial.primary_session);
    await env.settle(initial.primary_session.id);
    const baseline = (await env.client.call("tasks.get", { task: task.id })).task;
    const help = env.core.store.threads.create({
      kind: "a2a",
      title: "A helper's findings",
      agent_ids: ["superagent", "vera"],
      parent_id: initial.primary_session.id,
    });
    const ctx: CallContext = {
      role: "operator",
      actor: "agent",
      transport: "internal",
      session: undefined,
      log: createLog("test", true),
      agent: { id: "vera", thread_id: help.id, run_id: "run_help" },
    };
    const read = await env.core.dispatch("tasks.get", { task: task.id }, ctx);
    assert.equal(read.ok, true);
    for (const [method, fields] of [
      ["tasks.update", { description: "A helper's replacement", assignee: "vera" }],
      ["tasks.close", { state: "done" }],
      ["tasks.delete", {}],
      ["tasks.attach", { media_ids: ["media_unavailable"] }],
      ["tasks.detach", { media_id: "media_unavailable" }],
    ] as const) {
      const changed = await env.core.dispatch(method, { task: task.id, ...fields }, ctx, `helper-${method}`);
      assert.equal(changed.ok, false, method);
      assert.match(
        !changed.ok ? changed.error.message : "",
        method === "tasks.delete" || method === "tasks.detach" ? /human|owner/ : /helper reports/,
      );
    }
    const after = await env.client.call("tasks.get", { task: task.id });
    assert.deepEqual(after.task, baseline);
    assert.deepEqual(after.comments, []);
    assert.ok(after.consults.some((s) => s.id === help.id));
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
