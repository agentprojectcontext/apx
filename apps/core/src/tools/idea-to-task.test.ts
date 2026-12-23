// A saved idea becomes work only when the owner asks for it, whoever wrote it down (DECISIONS.md#d-326).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";

let idea = "";
let assignee = "";
const llm = scriptedLlm((_req, { said, afterTool }) => {
  if (afterTool) return say("done");
  if (!said.includes("Task "))
    return callTool("c1", "task_update", {
      task: idea,
      assignee,
      description: "One page with sizes",
      goal: "The page exists",
    });
  return say("ok");
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const send = async (agent: string, text: string) => {
  assignee = agent;
  idea = (await env.client.call("tasks.create", { title: "Write the size guide", description: "One page" })).id;
  assert.equal(env.core.store.tasks.get(idea)?.list, "ideas");
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: agent, title: "Chat" });
  await env.client.call("threads.send", { thread: chat.id, text });
  await env.settle(chat.id);
  return { task: env.core.store.tasks.get(idea), works: env.core.store.threads.byTask(idea).length };
};

for (const agent of ["superagent", "vera"])
  test(`${agent}, reaching for the owner's idea on its own, proposes it and nothing starts`, async () => {
    const { task, works } = await send(agent, "what are today's headlines?");
    assert.deepEqual([task?.proposed, task?.list, works], [true, "ideas", 0]);
  });

test("the owner asking for a task turns the idea into work with no card", async () => {
  const { task, works } = await send("superagent", "start a separate session for the size guide idea");
  assert.deepEqual([task?.proposed, task?.list, works], [undefined, "tasks", 1]);
});
