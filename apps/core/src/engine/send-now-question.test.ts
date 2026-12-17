// "Send now" while an agent waits for the owner's answer to its question: the question is closed and the run is at work
// again, instead of showing "waiting for you" while the turn reads the new message.
import assert from "node:assert/strict";
import { test } from "node:test";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

for (const operation of ["send now", "cancel turn"] as const) {
  test(`an open question on ${operation}: ${operation === "send now" ? "closed, the run works on" : "the run is canceled"}`, async () => {
    const release = Promise.withResolvers<void>();
    let resumed = false;
    let issued = false;
    const env = await startCore({
      llm: scriptedLlm(async (_req, { system, afterTool }) => {
        if (!system.includes("You are")) return say("Report");
        if (afterTool || issued) {
          resumed = true;
          await release.promise;
          return say("Read the new owner message.");
        }
        issued = true;
        return callTool("ready", "ask_owner", { question: "Which client is this report for?", can_continue: false });
      }),
    });
    try {
      const thread = await env.client.call("threads.create", { kind: "agent", agent_id: "superagent" });
      const started = await env.client.call("threads.send", { thread: thread.id, text: "Prepare the report." });
      await waitFor(
        async () => (await env.client.call("runs.pending", { thread: thread.id })).inputs.length === 1,
        "the question card is open",
      );
      assert.equal((await env.client.call("runs.get", { run: started.run.id })).state, "input-required");
      if (operation === "send now") {
        const next = await env.client.call("threads.send", {
          thread: thread.id,
          text: "It is for Acme. Read this now.",
          mode: "queue",
        });
        assert.deepEqual(await env.client.call("runs.send_now", { message: next.message.id }), { now: true });
        await waitFor(() => resumed, "the turn goes on with the owner's message");
        assert.deepEqual((await env.client.call("runs.pending", { thread: thread.id })).inputs, []);
        assert.equal((await env.client.call("runs.get", { run: started.run.id })).state, "working");
        assert.equal((await env.client.call("threads.get", { thread: thread.id })).thread.state, "working");
      } else {
        await env.client.call("threads.cancel", { thread: thread.id });
        await env.settle(thread.id);
        assert.equal((await env.client.call("runs.get", { run: started.run.id })).state, "canceled");
        assert.equal(resumed, false);
      }
      release.resolve();
      await env.settle(thread.id);
    } finally {
      release.resolve();
      await env.core.close();
      await env.cleanup();
    }
  });
}
