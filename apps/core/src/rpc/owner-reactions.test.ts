import assert from "node:assert/strict";
import { test } from "node:test";
import type { Params } from "@apx/protocol";
import { ownerFeedback } from "../engine/owner-feedback.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

test("owner feedback is reversible, local to a chat and agent and never starts a turn", async () => {
  const llm = scriptedLlm(() => say("ok"));
  const env = await startCore({ llm });
  try {
    const {
      client,
      core: { store },
    } = env;
    const chat = await client.call("threads.create", { kind: "agent", agent_id: "superagent" });
    const other = await client.call("threads.create", { kind: "agent", agent_id: "superagent" });
    const answer = () =>
      store.messages.add({
        thread_id: chat.id,
        author: { kind: "agent", id: "superagent" },
        parts: [{ type: "text", text: "Answer" }],
      }).id;
    const a = answer(),
      b = answer(),
      c = answer();
    const react = (message: string, emoji: Params<"threads.react">["emoji"]) =>
      client.call("threads.react", { thread: chat.id, message, emoji });
    const hint = () => ownerFeedback(store, chat, "superagent");
    store.messages.setReaction(a, "them", "👎");
    await react(b, "👎");
    await react(c, "👎");
    await react(c, "👎");
    assert.equal(hint(), undefined);
    await react(a, "😂");
    assert.equal(hint(), undefined);
    await react(a, "👎");
    assert.match(hint() ?? "", /unhelpful/);
    assert.equal(ownerFeedback(store, other, "superagent"), undefined);
    assert.equal(ownerFeedback(store, chat, "other"), undefined);
    await react(a, "👍");
    assert.equal(hint(), undefined);
    await react(b, "👍");
    await react(c, "👍");
    assert.match(hint() ?? "", /short answers.*helpful/);
    await react(a, null);
    assert.equal(hint(), undefined);
    assert.deepEqual(store.messages.get(a)?.reactions, [{ by: "them", emoji: "👎" }]);
    await assert.rejects(client.call("threads.react", { thread: other.id, message: a, emoji: "👍" }));
    const question = store.messages.add({
      thread_id: chat.id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "Question" }],
    });
    await assert.rejects(react(question.id, "👍"));
    assert.equal(store.runs.list(chat.id).length, 0);
    assert.equal(store.messages.list(chat.id).length, 4);
    assert.equal(llm.calls.length, 0);
    await react(a, "👍");
    await client.call("threads.send", { thread: chat.id, text: "Summarize" });
    await env.settle(chat.id);
    assert.match(JSON.stringify(llm.calls.at(-1)), /Style feedback only/);
    await react(a, null);
    await client.call("threads.send", { thread: chat.id, text: "And now?" });
    await env.settle(chat.id);
    assert.doesNotMatch(JSON.stringify(llm.calls.at(-1)), /Style feedback only/);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
