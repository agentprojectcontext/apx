import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

test("a task in review shows the hand-off that put it there, and loses it when work starts again", async () => {
  let task = "";
  const env = await startCore({
    llm: scriptedLlm((_req, { system, afterTool }) => {
      if (!system.startsWith("You are Vera")) return say("ok");
      if (afterTool) return say("Fixed the cut replies and added the slide.");
      return callTool("deliver", "task_update", { task, status: "review", why: "14 of 14 tests pass." });
    }),
  });
  try {
    const created = await env.client.call("tasks.create", { title: "Hotfix", description: "Fix the cut replies." });
    task = created.id;
    const before = await env.client.call("tasks.get", { task });
    assert.equal(before.result, undefined, "nothing delivered yet");
    await env.client.call("tasks.update", { task, assignee: "vera", status: "doing" });
    const store = env.core.store;
    await waitFor(() => store.tasks.get(task)?.status === "review", "vera hands it to review");
    for (const session of store.threads.byTask(task)) await env.settle(session.id);
    const review = await env.client.call("tasks.get", { task });
    assert.equal(review.task.state, "open");
    assert.equal(review.result?.text, "Fixed the cut replies and added the slide.");
    assert.equal(review.result?.verified, "14 of 14 tests pass.");
    assert.ok(review.result?.at, "when it was delivered");
    assert.ok(review.result?.thread_id && review.result.message_id, "it opens where it was said");

    await env.client.call("tasks.update", { task, status: "doing" });
    const again = await env.client.call("tasks.get", { task });
    assert.equal(again.result, undefined, "a round sent back is not the result");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
