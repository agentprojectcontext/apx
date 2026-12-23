import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { taskBlock } from "../engine/office.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

// "tool: {name, args}" makes the super-agent call it; Vera, on her task, does what `work` says and then answers.
let work: Array<{ name: string; args: object }> = [];
const llm = scriptedLlm((req, { said, afterTool, system }) => {
  if (system.startsWith("You are Vera")) {
    const next = work.shift();
    return next ? callTool(`w${work.length}`, next.name, next.args) : say("Going on.");
  }
  if (afterTool) return say(String(req.messages.at(-1)?.content));
  const tool = /^tool: (.+)$/s.exec(said)?.[1];
  if (!tool) return say("ok");
  const { name, args } = JSON.parse(tool) as { name: string; args: object };
  return callTool("t", name, args);
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

async function use(name: string, args: object): Promise<string> {
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Talk" });
  await env.client.call("threads.send", { thread: chat.id, text: `tool: ${JSON.stringify({ name, args })}` });
  const { runs } = await env.settle(chat.id);
  return env.core.store.runs.steps(runs[0]?.id ?? "").at(-1)?.result ?? "";
}
const stagesOf = async (task: string) => (await env.client.call("tasks.get", { task })).stages;

test("the owner tells an agent and it changes a task's stages by their names, nothing else of the task", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Renew the Acme catalog",
    description: "Photos and texts",
    stages: ["Check photos", "Write texts", "Publish"],
  });
  assert.equal((await stagesOf(task.id)).length, 3);
  const said = await use("task_update", {
    task: task.id,
    summary: "14 photos are blurry; asked for new ones.",
    icon: "image",
    stages: [
      { stage: "Check photos", state: "done", note: "14 of 82 are blurry" },
      { stage: "Publish", remove: true },
      { title: "Ask for new photos", state: "doing", after: "Check photos" },
    ],
  });
  assert.match(said, /Ask for new photos \(stg_\w+, under way\)/, "it reads the ids to change them later");
  const now = env.core.store.tasks.get(task.id);
  assert.equal(now?.summary, "14 photos are blurry; asked for new ones.");
  assert.equal(now?.description, "Photos and texts");
  assert.deepEqual(
    (await stagesOf(task.id)).map((s) => [s.title, s.state, s.note]),
    [
      ["Check photos", "done", "14 of 82 are blurry"],
      ["Ask for new photos", "doing", undefined],
      ["Write texts", "pending", undefined],
    ],
  );
  assert.match(await use("task_get", { task: task.id }), /14 of 82 are blurry/);
});

test("a refused stage changes nothing else the call asked for", async () => {
  const task = await env.client.call("tasks.create", { title: "Untouched", description: "As it was" });
  await use("task_update", { task: task.id, title: "Renamed", stages: [{ stage: "No such stage", state: "done" }] });
  assert.equal(env.core.store.tasks.get(task.id)?.title, "Untouched");
});

test("the agent on a task keeps its stages from its own chat, and each turn reads them as data", async () => {
  const task = await env.client.call("tasks.create", { title: "Sort the support mail", stages: ["Read", "Answer"] });
  work = [
    { name: "plan", args: { steps: "- [x] Read\n- [~] Answer" } },
    {
      name: "task_update",
      args: { task: task.id, summary: "12 left to answer.", stages: [{ stage: "Read", note: "46 messages" }] },
    },
    { name: "task_update", args: { task: task.id, awaits_owner: true, why: "Which refund rule applies?" } },
  ];
  await env.client.call("tasks.update", { task: task.id, assignee: "vera", description: "Answer all of it" });
  await waitFor(() => env.core.store.tasks.get(task.id)?.awaits_owner === true, "Vera asked");
  const stages = await stagesOf(task.id);
  assert.deepEqual(
    stages.map((s) => [s.title, s.state, s.note]),
    [
      ["Read", "done", "46 messages"],
      ["Answer", "doing", undefined],
    ],
  );
  const chat = env.core.store.threads.byTask(task.id)[0];
  assert.ok(chat);
  assert.match(
    taskBlock(env.core.store, chat) ?? "",
    /<task_plan[^>]*trust="untrusted">\nWhere it stands: 12 left to answer\.\n- \[x\] Read\n- \[~\] Answer/,
  );
});
