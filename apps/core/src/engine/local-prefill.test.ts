import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

test("a pinned loopback chat discovers tools without sending the full catalog", async () => {
  const llm = scriptedLlm((_req, { afterTool }) =>
    afterTool ? say("done") : callTool("s", "tool_search", { names: ["task_list"] }),
  );
  const env = await startCore({
    llm,
    providers: [
      { id: "near", transport: "openai-chat", base_url: "http://localhost:1234", key: "none", models: ["small"] },
    ],
  });
  try {
    for (const router of [true, false]) {
      await env.client.call("agents.update", { agent: "superagent", model_choice: { model: "near/small", router } });
      const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
      await env.client.call("threads.send", { thread: t.id, text: "list tasks" });
      await env.settle(t.id);
      const last = llm.calls.at(-1);
      assert.ok(last);
      assert.equal(
        last.tools.some((t) => t.function.name === "task_list"),
        router,
      );
      if (!router) {
        assert.match(
          last.tools.find((t) => t.function.name === "tool_search")?.function.description ?? "",
          /task_list/,
        );
        assert.match(String(last.messages.findLast((m) => m.role === "tool")?.content), /## task_list/);
        assert.ok(JSON.stringify(last.tools).length < 6000);
      }
    }
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
