import assert from "node:assert/strict";
import { test } from "node:test";
import { createLog } from "../log.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

test("one agent delivers in its main session; the original request survives summary edits and no comments are written", async () => {
  let taskId = "";
  const env = await startCore({
    llm: scriptedLlm((_req, { said, afterTool }) => {
      if (afterTool) return say("Finished: the green option is ready.");
      if (said.includes("Use green instead and finish"))
        return callTool("close", "task_close", {
          task: taskId,
          state: "done",
          note: "Verified the requested green option in the session fixture.",
        });
      return say("Ready for the next instruction.");
    }),
  });
  try {
    const source = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const original = `Prepare the blue option. Keep this request intact. ${"Original detail. ".repeat(350)}`;
    const sent = await env.client.call("threads.send", { thread: source.id, text: original });
    await env.settle(source.id);
    const task = await env.client.call("tasks.create", {
      title: "Prepare the option",
      goal: "The requested option is ready",
      description: "An editable working summary",
      source_message: sent.message.id,
      assignee: "superagent",
    });
    taskId = task.id;
    const initial = await env.client.call("tasks.get", { task: task.id });
    assert.ok(initial.primary_session);
    const main = initial.primary_session.id;
    await env.settle(main);
    assert.deepEqual(initial.task.asked, [
      {
        text: original,
        at: sent.message.created_at,
        by: "superagent",
        message_id: sent.message.id,
        thread_id: source.id,
      },
    ]);
    await env.client.call("tasks.update", {
      task: task.id,
      description: "A revised summary, not the original request",
    });
    const edited = await env.client.call("tasks.get", { task: task.id });
    assert.deepEqual(edited.task.asked, initial.task.asked);
    assert.equal(edited.primary_session?.id, main);
    assert.equal(edited.task.description, "A revised summary, not the original request");
    const sourceRead = await env.client.call("threads.get", { thread: source.id });
    assert.equal(sourceRead.messages.find((m) => m.id === sent.message.id)?.parts[0]?.type, "text");
    await env.client.call("threads.send", { thread: main, text: "Use green instead and finish" });
    await env.settle(main);
    const done = await env.client.call("tasks.get", { task: task.id });
    assert.equal(done.task.state, "done");
    assert.equal(done.primary_session?.id, main);
    assert.equal(done.sessions.length, 1);
    assert.equal(done.result?.text, "Finished: the green option is ready.");
    assert.equal(done.result?.thread_id, main);
    assert.ok(done.result?.message_id);
    assert.deepEqual(done.comments, []);
    assert.deepEqual(done.task.asked, initial.task.asked);
    await env.client.call("threads.send", { thread: main, text: "Thanks for the result" });
    await env.settle(main);
    assert.deepEqual(
      (await env.client.call("tasks.get", { task: task.id })).result,
      done.result,
      "later conversation must not replace the closing turn's delivery",
    );
    await env.client.call("tasks.close", { task: task.id, state: "open" });
    assert.equal((await env.client.call("tasks.get", { task: task.id })).result, undefined);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("an owner's source cannot be forged by an agent, and editing a summary cannot rewrite it", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  try {
    const source = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const sent = await env.client.call("threads.send", { thread: source.id, text: "Keep my exact request" });
    await env.settle(source.id);
    const input = { title: "Linked request", source_message: sent.message.id };
    const forged = await env.core.dispatch(
      "tasks.create",
      input,
      {
        actor: "agent",
        role: "operator",
        transport: "internal",
        session: undefined,
        log: createLog("test", true),
        agent: {
          id: "superagent",
          thread_id: source.id,
          run_id: sent.run.id,
        },
      },
      "forged-source",
    );
    assert.equal(forged.ok, false);
    assert.match(!forged.ok ? forged.error.message : "", /only the owner selects/);
    const task = await env.client.call("tasks.create", input);
    const before = (await env.client.call("tasks.get", { task: task.id })).task.asked;
    await assert.rejects(
      env.client.call("tasks.update", { task: task.id, asked: [] } as never),
      /invalid|unrecognized/i,
    );
    assert.deepEqual((await env.client.call("tasks.get", { task: task.id })).task.asked, before);
    const legacyThread = env.core.store.threads.create({
      kind: "task",
      title: "Earlier captured request",
      agent_ids: [],
    });
    const legacy = env.core.store.tasks.create({
      title: "Earlier captured request",
      thread_id: legacyThread.id,
      status: "backlog",
      by: "owner",
      asked: [
        {
          text: "Keep my exact request",
          at: sent.message.created_at,
          by: "superagent",
          message_id: sent.message.id,
        },
      ],
    });
    const linked = await env.client.call("tasks.get", { task: legacy.id });
    assert.equal(linked.task.asked?.[0]?.thread_id, source.id);
    assert.equal(linked.task.asked?.[0]?.text, "Keep my exact request");
    const answer = env.core.store.messages.list(source.id, 20).find((m) => m.author.kind === "agent");
    assert.ok(answer);
    await assert.rejects(
      env.client.call("tasks.create", { ...input, source_message: answer.id }),
      /owner message unavailable/,
    );
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
