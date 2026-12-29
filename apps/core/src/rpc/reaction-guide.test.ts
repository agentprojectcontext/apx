import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

for (const explain of [false, true])
  test(`first reaction: explain=${explain}, once per home, even while busy`, async () => {
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const llm = scriptedLlm(async () => {
      entered.resolve();
      await finish.promise;
      return say("Finished");
    });
    let env = await startCore({ llm });
    try {
      const {
        client,
        core: { store },
      } = env;
      const add = async () => {
        const chat = await client.call("threads.create", { kind: "agent", agent_id: "superagent" });
        const answer = store.messages.add({
          thread_id: chat.id,
          author: { kind: "agent", id: "superagent" },
          parts: [{ type: "text", text: "Answer" }],
        });
        return { thread: chat.id, message: answer.id };
      };
      const a = await add();
      const b = await add();
      const reaction = (m: typeof a) =>
        env.core.store.messages.get(m.message)?.reactions?.find((r) => r.by === "owner");
      store.messages.setReaction(a.message, "them", "❤️");
      await client.call("threads.react", { ...a, emoji: null });
      await assert.rejects(client.call("threads.react", { ...a, thread: b.thread, emoji: "👍" }));
      await client.call("threads.send", { thread: a.thread, text: "Keep working" });
      await entered.promise;
      await Promise.all([a, b].map((m) => client.call("threads.react", { ...m, emoji: "❤️" })));
      const [first, other] = reaction(a)?.guide ? ([a, b] as const) : ([b, a] as const);
      assert.equal(reaction(other)?.guide, undefined);
      assert.deepEqual(reaction(first)?.guide, { name: store.agents.get("superagent")?.name, explained: false });
      await client.call("threads.react", { ...first, emoji: "🔥" });
      await assert.rejects(client.call("threads.reaction_guide", { ...first, thread: other.thread, explain: true }));
      await client.call("threads.reaction_guide", { ...first, explain });
      await client.call("threads.reaction_guide", { ...first, explain: !explain });
      assert.equal(reaction(first)?.guide?.explained, explain ? true : undefined);
      assert.equal(reaction(first)?.emoji, "🔥");
      assert.equal(llm.calls.length, 1);
      assert.equal(store.runs.list(a.thread).length, 1);
      assert.equal(store.runs.list(b.thread).length, 0);
      finish.resolve();
      await env.settle(a.thread);
      assert.ok(
        store.messages.list(a.thread).some((m) => m.parts.some((p) => p.type === "text" && p.text === "Finished")),
      );
      await env.core.close();
      env = await startCore({ llm, home: env.home });
      assert.equal(reaction(first)?.guide?.explained, explain ? true : undefined);
      await env.client.call("threads.react", { ...first, emoji: null });
      await env.client.call("threads.reaction_guide", { ...first, explain: true });
      assert.equal(reaction(first), undefined);
      await env.client.call("threads.react", { ...first, emoji: "👍" });
      assert.equal(reaction(first)?.guide, undefined);
    } finally {
      finish.resolve();
      await env.core.close();
      await env.cleanup();
    }
  });
