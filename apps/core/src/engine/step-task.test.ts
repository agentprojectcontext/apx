import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { taskWords } from "../testkit/task-words.ts";
import { callTool, pendingInput, say, scriptedLlm, startCore } from "./testkit.ts";

// The owner's message is the call: a tool's name and its arguments.
const llm = scriptedLlm((_req, { said, afterTool }) => {
  if (afterTool) return say("Done.");
  const [tool = "", args = "{}"] = said.split("|");
  return callTool("one", tool, JSON.parse(args));
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

/** The step the owner sees for that call, in a chat of its own or in the one given. */
async function stepOf(tool: string, args: unknown, thread?: string) {
  const at = thread ?? (await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" })).id;
  await taskWords(env, { thread: at, text: `${tool}|${JSON.stringify(args)}` });
  await env.settle(at);
  const { messages } = await env.client.call("threads.get", { thread: at });
  const step = messages.flatMap((m) => m.parts).findLast((p) => p.type === "tool");
  assert.ok(step?.type === "tool");
  return step;
}

test("a step that reads or changes a task says which one, so the owner can open it", async () => {
  const task = await env.client.call("tasks.create", { title: "Renew the catalog" });
  assert.equal((await stepOf("task_get", { task: task.id })).task, task.id);
  assert.equal((await stepOf("task_update", { task: task.id, title: "Renew the spring catalog" })).task, task.id);
});

test("a step on no task, on one that does not exist or on several names none", async () => {
  assert.equal((await stepOf("task_get", { task: "task_00000000" })).task, undefined);
  assert.equal((await stepOf("task_list", {})).task, undefined);
});

test("a task's own chat does not point at itself", async () => {
  const task = await env.client.call("tasks.create", { title: "Sort the support mail" });
  const work = env.core.store.threads.create({
    kind: "loose",
    title: "The work",
    agent_ids: ["superagent"],
    task_id: task.id,
  });
  assert.equal((await stepOf("task_get", { task: task.id }, work.id)).task, undefined);
});

test("a change the owner approved on its card names its task too", async () => {
  const task = await env.client.call("tasks.create", { title: "Prepare the fair", assignee: "superagent" });
  await env.client.call("tasks.pause", { task: task.id, paused: true });
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await taskWords(env, {
    thread: chat.id,
    text: `task_update|${JSON.stringify({ task: task.id, paused: false })}`,
  });
  const input = await pendingInput(env.client, chat.id);
  await env.client.call("runs.respond", { input: input.id, decision: "approve" });
  await env.settle(chat.id);
  const { messages } = await env.client.call("threads.get", { thread: chat.id });
  const step = messages.flatMap((m) => m.parts).findLast((p) => p.type === "tool");
  assert.equal(step?.type === "tool" && step.task, task.id);
});
