import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

test("pending notices link the latest task card per chat, not session offers, answers or stale copies", async () => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Done.")) });
  try {
    await env.client.call("setup.finish", {});
    const task = await env.client.call("tasks.create", { title: "Draft the agenda", propose: true });
    const { store } = env.core;
    const chat = store.threads.create({ kind: "loose", agent_ids: ["superagent"], title: "Agenda" });
    const author = { kind: "agent", id: "superagent" } as const;
    const card = { type: "task", task_id: task.id, title: task.title } as const;
    const offer = {
      type: "work_offer",
      kind: "task",
      task_id: task.id,
      offer_id: "off_task",
      title: task.title,
      state: "offered",
    } as const;
    store.messages.add({ thread_id: chat.id, author, parts: [card] });
    const last = store.messages.add({ thread_id: chat.id, author, parts: [card] });
    const home = store.messages.add({ thread_id: "home", author, parts: [offer] });
    store.messages.add({
      thread_id: "home",
      author,
      parts: [
        { ...offer, offer_id: "off_other", state: "closed" },
        { ...offer, kind: "session", offer_id: "off_session" },
      ],
    });
    const pending = async (thread?: string) =>
      (await env.client.call("runs.pending", thread ? { thread } : {})).proposals ?? [];
    assert.deepEqual(await pending(chat.id), [
      { id: task.id, thread_id: chat.id, message_id: last.id, prompt: task.title },
    ]);
    assert.deepEqual(await pending("home"), [
      { id: task.id, thread_id: "home", message_id: home.id, prompt: task.title },
    ]);
    assert.equal((await pending()).length, 2);
    assert.equal((await env.client.call("runs.pending", {})).inputs.length, 0);
    store.tasks.change(task.id, { proposed: false }, "owner");
    assert.deepEqual(await pending(), []);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
