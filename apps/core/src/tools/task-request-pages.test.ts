import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";

test("the full saved request is readable in stable pages after editing its summary or losing its source message", async () => {
  const llm = scriptedLlm((req, { said, afterTool }) =>
    afterTool
      ? say(String(req.messages.at(-1)?.content))
      : said.startsWith("read ")
        ? callTool("read", "task_get", JSON.parse(said.slice(5)))
        : say("Request recorded."),
  );
  const env = await startCore({ llm });
  try {
    const source = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const text = `Original request\n${"Keep this detail 💚. ".repeat(650)}\nLast original detail`;
    const sent = await env.client.call("threads.send", { thread: source.id, text });
    await env.settle(source.id);
    const task = await env.client.call("tasks.create", {
      title: "Saved original",
      description: "Editable summary",
      source_message: sent.message.id,
    });
    const reader = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const read = async (args: object) => {
      await env.client.call("threads.send", { thread: reader.id, text: `read ${JSON.stringify(args)}` });
      await env.settle(reader.id);
      return String(llm.calls.at(-1)?.messages.at(-1)?.content);
    };
    let page: string | null = "0";
    const fragments: string[] = [];
    let revision: string | undefined;
    while (page !== null) {
      const response = await read({ task: task.id, request_page: page });
      const data = JSON.parse(response.slice(response.indexOf("{"), response.lastIndexOf("}") + 1)) as {
        text: string;
        revision: string;
        next_page: string | null;
      };
      revision ??= data.revision;
      assert.equal(data.revision, revision);
      fragments.push(data.text);
      page = data.next_page;
      if (fragments.length === 1) {
        await env.client.call("tasks.update", { task: task.id, description: "A different summary" });
        env.core.store.messages.drop(source.id, [sent.message.id]);
      }
    }
    const original = JSON.parse(fragments.join(""));
    assert.equal(original.length, 1);
    assert.equal(original[0].text, text);
    assert.equal(original[0].thread_id, source.id);
    assert.equal(original[0].message_id, sent.message.id);
    assert.deepEqual(original, (await env.client.call("tasks.get", { task: task.id })).task.asked);
    assert.match(await read({ task: task.id, request_page: "abc" }), /request_page: use 0/);
    assert.match(await read({ task: task.id, request_page: "0", description_page: "0" }), /not both/);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
