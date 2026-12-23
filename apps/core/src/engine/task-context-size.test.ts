// A task's run reads a small, fixed-size task block: title, done-when, state and pointers. History, comments,
// earlier sessions and long briefs stay on the task for task_get (DECISIONS.md#d-312).
import assert from "node:assert/strict";
import { test } from "node:test";
import { taskWords } from "../testkit/task-words.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

/** What a task's turn carries about the task (DECISIONS.md#d-312); raising either needs a DECISIONS.md entry. */
const TASK_BLOCK_BUDGET = 3_400;
const TYPICAL_BUDGET = 1_200;

const long = (word: string, chars: number) => `${word} `.repeat(Math.ceil(chars / (word.length + 1))).slice(0, chars);

/** The task block of the first turn an agent takes in a chat for the task. */
async function firstBlock(
  env: Awaited<ReturnType<typeof startCore>>,
  llm: ReturnType<typeof scriptedLlm>,
  task: string,
) {
  const store = env.core.store;
  const chat = store.threads.create({ kind: "loose", title: "Work", agent_ids: ["vera"], task_id: task });
  await taskWords(env, { thread: chat.id, text: "Go on." });
  await env.settle(chat.id);
  const input = String(
    llm.calls.find((c) => String(c.messages[0]?.content).startsWith("You are Vera"))?.messages.at(-1)?.content,
  );
  const system = String(
    llm.calls.find((c) => String(c.messages[0]?.content).startsWith("You are Vera"))?.messages[0]?.content,
  );
  // How to work a task is told once, in the chat's system prompt, not in every turn's block.
  assert.equal(system.split("## Your task").length, 2, "the system prompt says how to work a task once");
  const block = /\[task\]\n([\s\S]*?)(?=\n\n|$)/.exec(input)?.[1] ?? "";
  assert.doesNotMatch(block, /Where code work goes|You own this task until/);
  return block;
}

test("a typical task's run reads a short task block", async () => {
  const llm = scriptedLlm(() => say("Working on it."));
  const env = await startCore({ llm });
  try {
    const store = env.core.store;
    const task = await env.client.call("tasks.create", {
      title: "Fix the export button",
      description: long("The export button on the invoices page does nothing on Safari.", 500),
      goal: "Exporting invoices downloads a CSV on Safari and Chrome",
    });
    store.tasks.change(
      task.id,
      { plan: "- [x] Reproduce on Safari\n- [x] Find the handler\n- [~] Fix the click\n- [ ] Test both browsers" },
      "vera",
    );
    for (let i = 0; i < 10; i++)
      store.messages.add({
        thread_id: task.thread_id,
        author: { kind: "agent", id: "vera" },
        parts: [{ type: "text", text: `COMMENT-${i} ${long("note", 300)}` }],
      });
    store.threads.create({ kind: "loose", title: "Earlier", agent_ids: ["scout"], task_id: task.id });
    const block = await firstBlock(env, llm, task.id);
    assert.match(block, /Done when:\n.*Exporting invoices downloads a CSV/);
    assert.doesNotMatch(block, /COMMENT-\d/);
    assert.ok(
      block.length <= TYPICAL_BUDGET,
      `task block is ${block.length} chars, budget ${TYPICAL_BUDGET}:\n${block}`,
    );
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a heavy task's run reads a task block within budget, without its history, comments or earlier sessions", async () => {
  const llm = scriptedLlm(() => say("Working on it."));
  const env = await startCore({ llm });
  try {
    const store = env.core.store;
    const thread = store.threads.create({ kind: "task", title: "Android release", agent_ids: ["vera"] });
    const at = new Date().toISOString();
    const task = store.tasks.create({
      title: "Ship the Android release",
      description: long("brief", 3_000),
      goal: "The signed build is on the store's internal track and opens on a phone",
      asked: [1, 2, 3].map((i) => ({ text: long(`owner${i}`, 1_500), at, by: "superagent" })),
      status: "doing",
      assignee: "vera",
      thread_id: thread.id,
      by: "superagent",
    });
    const plan = Array.from({ length: 40 }, (_, i) => `- [${i < 30 ? "x" : " "}] Step ${i}: ${long("work", 80)}`);
    store.tasks.change(task.id, { plan: plan.join("\n") }, "vera");
    for (let i = 0; i < 40; i++) {
      store.messages.add({
        thread_id: task.thread_id,
        author: { kind: "agent", id: "vera" },
        parts: [{ type: "text", text: `COMMENT-${i} ${long("note", 400)}` }],
      });
      store.tasks.change(task.id, { description: `${long("rewrite", 2_000)} ${i}` }, "vera");
    }
    const earlier = [0, 1, 2].map(
      (i) => store.threads.create({ kind: "loose", title: `Earlier ${i}`, agent_ids: ["scout"], task_id: task.id }).id,
    );
    const block = await firstBlock(env, llm, task.id);
    assert.match(block, new RegExp(`Task ${task.id}`));
    assert.match(block, /Done when:\n.*\nThe signed build is on the store's internal track/);
    assert.doesNotMatch(block, /COMMENT-\d/, "comments stay on the task");
    for (const id of earlier) assert.ok(!block.includes(id), "earlier sessions stay on the task");
    assert.ok(
      block.length <= TASK_BLOCK_BUDGET,
      `task block is ${block.length} chars, budget ${TASK_BLOCK_BUDGET}:\n${block}`,
    );
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
