import assert from "node:assert/strict";
import { test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { waitFor } from "../testkit/platform.ts";
import { taskWords } from "../testkit/task-words.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

for (const failure of ["empty", "failed"] as const) {
  test(`task consult persists ${failure} outcome in the response and its original card`, async () => {
    let caller = "";
    const env = await startCore({
      llm: scriptedLlm(async (_req, { system, said, afterTool }) => {
        if (system.startsWith("You are Helper")) {
          await waitFor(() => env.core.store.runs.list(caller).every((r) => Boolean(r.ended_at)), "caller ended");
          if (failure === "failed") throw new Error("Consult unavailable");
          return say("");
        }
        if (!afterTool && said === "Ask @Helper")
          return callTool("ask", "delegate", { agent: "helper", task: "Check this.", wait_s: 0 });
        return say("Received the outcome.");
      }),
    });
    try {
      await env.client.call("agents.create", { slug: "helper", name: "Helper" });
      const created = await env.client.call("tasks.create", { title: "Check the change" });
      const chat = env.core.store.threads.create({
        kind: "loose",
        title: "Responsible session",
        agent_ids: ["superagent"],
        task_id: created.id,
      });
      caller = chat.id;
      await taskWords(env, { thread: chat.id, text: "Ask @Helper" });
      await env.settle(chat.id);
      const child = env.core.store.threads.children(chat.id)[0];
      assert.ok(child);
      await env.settle(child);
      await waitFor(
        () =>
          env.core.store.runs
            .list(chat.id)
            .some((r) => r.input?.origin.kind === "delegation_result" && Boolean(r.ended_at)),
        "persisted delegate outcome",
      );
      await env.settle(chat.id);
      const loaded = await env.client.call("threads.get", { thread: chat.id });
      const resultRun = env.core.store.runs.list(chat.id).find((r) => r.input?.origin.kind === "delegation_result");
      assert.ok(resultRun);
      const response = loaded.messages
        .find((m) => m.run_id === resultRun.id)
        ?.parts.find((p) => p.type === "subthread");
      assert.ok(response);
      assert.equal(resultRun.input?.origin.kind, "delegation_result");
      assert.equal(response.thread_id, child);
      const made = await env.client.call("clients.create", { name: "Scoped reader", scopes: ["chat"] });
      const scoped = new ApxClient({ url: env.core.url, clientToken: made.token });
      await assert.rejects(scoped.call("threads.get", { thread: response.thread_id }), /only use the chats it started/);
      const socket = await new ApxClient({ url: env.core.url, token: made.token }).connect();
      try {
        await assert.rejects(
          socket.call("threads.get", { thread: response.thread_id }),
          /only use the chats it started/,
        );
      } finally {
        socket.close();
      }
      const card = env.core.store.messages
        .list(chat.id, 50)
        .flatMap((m) => m.parts)
        .find((p) => p.type === "subthread");
      assert.equal(card?.type, "subthread");
      if (card?.type !== "subthread") throw new Error("Missing consult card");
      if (failure === "empty") {
        assert.equal(response.issue, "no_answer");
        assert.equal(card.issue, "no_answer");
      } else {
        assert.equal(response.state, "failed");
        assert.equal(card.state, "failed");
        assert.equal(response.end_reason, "failed");
      }
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}
