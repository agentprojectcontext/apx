import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

test("a chat's last line says when it is the owner's, until the agent answers", async () => {
  let answer = () => {};
  const held = new Promise<void>((done) => {
    answer = done;
  });
  const env = await startCore({
    port: 0,
    llm: scriptedLlm(async () => {
      await held;
      return say("On it.");
    }),
  });
  try {
    const { threads } = env.core.store;
    const chat = threads.create({ kind: "loose", title: "Order", agent_ids: ["superagent"] });
    await env.client.call("threads.send", { thread: chat.id, text: "Count the shelves" });
    const asked = threads.get(chat.id);
    assert.equal(asked?.preview, "Count the shelves");
    assert.equal(asked?.preview_by_owner, true);
    answer();
    await waitFor(() => threads.get(chat.id)?.preview === "On it.");
    assert.equal(threads.get(chat.id)?.preview_by_owner, undefined);
  } finally {
    answer();
    await env.core.close();
    await env.cleanup();
  }
});
