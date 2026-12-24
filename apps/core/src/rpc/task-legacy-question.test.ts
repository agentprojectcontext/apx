import assert from "node:assert/strict";
import { test } from "node:test";
import { commentTaskWait, manualTaskWait } from "../domain/task-input-wait.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { taskWords } from "../testkit/task-words.ts";

test("a main-session reply answers a legacy question without removing a separate manual hold or history", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("I received your answer.")) });
  try {
    for (const manual of [false, true]) {
      const task = await env.client.call("tasks.create", {
        title: "Earlier question",
        description: "Complete the request",
        assignee: "superagent",
      });
      const detail = await env.client.call("tasks.get", { task: task.id });
      assert.ok(detail.primary_session);
      const main = detail.primary_session.id;
      await env.settle(main);
      const legacy = env.core.store.messages.add({
        thread_id: task.thread_id,
        author: { kind: "agent", id: "superagent" },
        parts: [{ type: "text", text: "@owner Which option should I use?" }],
      });
      if (manual) manualTaskWait(env.core.store, task, true);
      const waiting = commentTaskWait(env.core.store, task, true);
      env.core.store.tasks.change(task.id, { awaits_owner: waiting }, "superagent");
      await taskWords(env, { thread: main, text: "Use the blue option" });
      await env.settle(main);
      const after = await env.client.call("tasks.get", { task: task.id });
      assert.equal(after.task.awaits_owner, manual);
      assert.equal(env.core.store.threads.context(task.thread_id).task_input_wait?.comment, false);
      assert.deepEqual(after.comments, [legacy]);
      assert.ok(
        env.core.store.messages
          .list(main, 50)
          .some((m) => m.parts.some((p) => p.type === "text" && p.text === "Use the blue option")),
      );
    }
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
