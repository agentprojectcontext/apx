// A saved idea becomes work only when the owner asks for it, whoever wrote it down (DECISIONS.md#d-326).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";

let idea = "";
let assignee = "";
// What the agent changes first, to make the idea look like work.
let first: object | undefined;
let assigned = false;
const llm = scriptedLlm((_req, { said, afterTool }) => {
  if (afterTool && assigned) return say("done");
  if (!said.includes("Task ") && first) {
    const args = { task: idea, ...first };
    first = undefined;
    return callTool("c0", "task_update", args);
  }
  assigned = !said.includes("Task ");
  if (assigned)
    return callTool("c1", "task_update", {
      asked: said.includes("start a separate session"),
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
  assigned = false;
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

for (const [what, change] of [
  ["a line on where it stands", { summary: "Half the sizes are in" }],
  ["stages", { stages: [{ title: "Sizes", state: "done" }] }],
  ["a date", { due_at: "2099-01-05" }],
  ["another kind", { kind: "errand" }],
  ["a new column", { status: "doing" }],
] as const)
  test(`writing ${what} on an idea first does not let an agent start it on its own`, async () => {
    first = change;
    const { task, works } = await send("vera", "what are today's headlines?");
    assert.deepEqual([task?.proposed, works], [true, 0]);
  });

test("nor does calling the method without the tool", async () => {
  await send("vera", "what are today's headlines?");
  const run = env.core.store.runs.list(env.core.store.threads.list({ limit: 1 })[0]?.id ?? "")[0];
  assert.ok(run);
  const kept = await env.client.call("tasks.create", { title: "Pack the samples", description: "All sizes" });
  const r = await env.core.dispatch(
    "tasks.update",
    { task: kept.id, assignee: "vera" },
    {
      role: "operator",
      actor: "agent",
      transport: "internal",
      session: undefined,
      log: createLog("test", true),
      agent: { id: "vera", run_id: run.id, thread_id: run.thread_id },
    },
    "m1",
  );
  assert.equal(r.ok, true);
  assert.deepEqual(
    [env.core.store.tasks.get(kept.id)?.proposed, env.core.store.threads.byTask(kept.id).length],
    [true, 0],
  );
});
