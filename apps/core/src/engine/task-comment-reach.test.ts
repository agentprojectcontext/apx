// Retired comment tools cannot bypass task scope; helper advice stays with its caller, not on another project's task.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { removeDir, tempDir } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

for (const external of [false, true]) {
  test(`${external ? "an outside app's chat" : "the owner's agent"} cannot write retired comments on another project's task`, async () => {
    const folder = tempDir("apx-comment-reach-");
    const repo = folder.path;
    fs.writeFileSync(path.join(repo, "AGENTS.md"), "# Clinic\n");
    let task = "";
    const llm = scriptedLlm((_req, { afterTool }) =>
      afterTool
        ? say("Reported to my caller.")
        : callTool("comment", "task_comment", { task, text: "@yago Is the clinic report in your notes?" }),
    );
    const env = await startCore({ llm });
    try {
      const project = (await env.client.call("projects.register", { path: repo })).project;
      const record = await env.client.call("tasks.create", {
        title: "Clinic report",
        description: "Check the report.",
        project: project.id,
      });
      task = record.id;
      const legacy = env.core.store.messages.add({
        thread_id: record.thread_id,
        author: { kind: "user" },
        parts: [{ type: "text", text: "Keep the original report." }],
      });
      const before = await env.client.call("tasks.get", { task });
      const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "scout" });
      if (external) env.core.store.threads.mergeContext(chat.id, { client: "external" });
      await env.client.call("threads.send", { thread: chat.id, text: "Leave a note about the clinic report." });
      await env.settle(chat.id);
      assert.ok(
        llm.calls.every((c) =>
          c.tools.every((tool) => tool.function.name !== "task_comment" && tool.function.name !== "task_tidy"),
        ),
      );
      assert.match(JSON.stringify(llm.calls.at(-1)?.messages.at(-1)?.content), /unknown tool.*task_comment/);
      assert.deepEqual(
        env.core.store.runs.list(chat.id).flatMap((r) => env.core.store.runs.steps(r.id)),
        [],
      );
      assert.deepEqual(await env.client.call("tasks.get", { task }), before);
      assert.deepEqual(env.core.store.messages.list(record.thread_id), [legacy]);
      assert.deepEqual(env.core.store.threads.children(record.thread_id), []);
      assert.deepEqual(env.core.store.threads.children(chat.id), []);
    } finally {
      await env.core.close();
      await env.cleanup();
      await removeDir(repo);
    }
  });
}

test("asking a teammate in another project uses explicit delegation and reports only to the asking session", async () => {
  const folder = tempDir("apx-delegate-reach-");
  const repo = folder.path;
  fs.writeFileSync(path.join(repo, "AGENTS.md"), "# Clinic\n");
  let helper = "";
  const llm = scriptedLlm((_req, { system, afterTool }) => {
    if (system.startsWith("You are Yago")) return say("The clinic report is in my notes.");
    return afterTool
      ? say("Yago found the report.")
      : callTool("help", "delegate", { agent: helper, task: "Is the clinic report in your notes?" });
  });
  const env = await startCore({ llm });
  try {
    const project = (await env.client.call("projects.register", { path: repo })).project;
    helper = (await env.client.call("agents.create", { project_id: project.id, slug: "yago", name: "Yago" })).id;
    const task = await env.client.call("tasks.create", {
      title: "Clinic report",
      description: "Check the report.",
      project: project.id,
    });
    const before = await env.client.call("tasks.get", { task: task.id });
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "scout" });
    await env.client.call("threads.send", { thread: chat.id, text: "Ask about the clinic report." });
    await env.settle(chat.id);
    const child = env.core.store.threads.children(chat.id)[0];
    assert.ok(child);
    assert.equal(env.core.store.threads.get(child)?.project_id, project.id);
    assert.ok(env.core.store.threads.get(child)?.agent_ids.includes(helper));
    const result = llm.calls.flatMap((c) => c.messages).find((m) => m.role === "tool" && m.tool_call_id === "help");
    assert.match(String(result?.content), /clinic report is in my notes/);
    assert.deepEqual(
      await env.client.call("tasks.get", { task: task.id }),
      before,
      "advice cannot change another project's task",
    );
  } finally {
    await env.core.close();
    await env.cleanup();
    await removeDir(repo);
  }
});
