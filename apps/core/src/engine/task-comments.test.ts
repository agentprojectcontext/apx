// Work, questions and reports belong to sessions; legacy root comments remain readable and immutable.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AssistantItem } from "../providers/types.ts";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

/** What each tool call answered, by the marker of the case that made it. */
const results = new Map<string, string[]>();
const taskOf = (text: string) => /Task (task_\w+):/.exec(text)?.[1] ?? "";
const CASES = [
  "NOTE-CASE",
  "HELPER-CASE",
  "OUTSIDE-MIDPLAN-CASE",
  "MIDPLAN-CASE",
  "WORKER-CASE",
  "DONE-CASE",
  "BLANKS-CASE",
  "TIDY-CASE",
];

const llm = scriptedLlm((req, { system, said, afterTool }) => {
  const all = JSON.stringify(req.messages);
  const tools = req.messages.filter((m) => m.role === "tool").length;
  // The case this turn works on: its task's own description (other tasks may show up in its context).
  const latest = req.messages.findLast((m) => m.role === "user" && /Task task_\w+:/.test(String(m.content)));
  const described = env?.core.store.tasks.get(taskOf(String(latest?.content ?? "")))?.description ?? said;
  const marker = CASES.find((c) => described.includes(c)) ?? "";
  if (afterTool) results.set(marker, [...(results.get(marker) ?? []), String(req.messages.at(-1)?.content)]);
  const task = taskOf(String(latest?.content ?? ""));
  if (system.startsWith("You are Scout")) return say("The hinge on the back door is loose.");
  if (system.startsWith("You are Vera")) {
    if (marker === "NOTE-CASE") {
      if (tools === 0) return callTool("n0", "plan", { steps: "- [~] Count the shelves (half counted)" });
      if (tools === 1)
        return callTool("n1", "ask_owner", {
          question: "Should I count the back room too, or only the shop floor?",
          can_continue: true,
        });
      return say("Asked the owner.");
    }
    if (marker === "HELPER-CASE") {
      if (tools === 0) return callTool("h0", "plan", { steps: "- [x] Fix the doors\n- [~] Review with Scout" });
      if (tools === 1) return callTool("h1", "delegate", { agent: "scout", task: "Review the doors." });
      return say("Reviewed.");
    }
    if (marker === "MIDPLAN-CASE" || marker === "OUTSIDE-MIDPLAN-CASE") {
      if (tools === 0) {
        // This work chat belongs to an outside app: its agent works for that app, not for the owner.
        const [chat] = marker === "OUTSIDE-MIDPLAN-CASE" ? (env?.core.store.threads.byTask(task) ?? []) : [];
        if (chat) env.core.store.threads.mergeContext(chat.id, { client: "external" });
        return callTool("m0", "plan", { steps: "- [~] Paint the hall\n- [ ] Review it" });
      }
      if (tools === 1) return callTool("m1", "delegate", { agent: "scout", task: "Which paint is best?" });
      return say("Painting.");
    }
    if (marker === "WORKER-CASE") {
      if (tools === 0) return callTool("w0", "plan", { steps: "- [~] Find the leak\n- [ ] Fix it\n- [ ] Review it" });
      if (tools === 1)
        return callTool("w1", "delegate", {
          worker: { name: "searcher", instructions: "Search the logs and report the lines that matter." },
          task: "Find where the pipe leaks in the logs.",
          wait_s: 0,
        });
      return say("Searching.");
    }
    if (marker === "DONE-CASE") {
      if (tools === 0) return callTool("d0", "plan", { steps: "- [x] Sweep\n- [x] Check the floor" });
      return say("Swept and checked: the floor is clean.");
    }
    if (marker === "BLANKS-CASE") {
      if (tools === 0) {
        // Text, then three tool calls, then the question: the posted answer keeps one blank line between them.
        const message: AssistantItem = {
          role: "assistant",
          content: "Checked the stock.",
          tool_calls: ["b0", "b1", "b2"].map((id) => ({
            id,
            type: "function" as const,
            function: { name: "task_get", arguments: JSON.stringify({ task }) },
          })),
        };
        return { message };
      }
      return say("@owner Should I order A4 or Letter paper for the office?");
    }
  }
  if (said.includes("TIDY-CASE")) {
    if (!afterTool) return callTool("t0", "task_tidy", {});
    if (tools === 1) return callTool("t1", "task_tidy", { task: /(task_\w+) ·/.exec(all)?.[1] ?? "" });
    return say("Listed.");
  }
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

const agentComments = (thread: string, run?: string) =>
  env.core.store.messages
    .list(thread, 100)
    .filter((m) => m.author.kind === "agent" && (!run || m.run_id === run))
    .map((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""))
    .filter(Boolean);

async function work(title: string, marker: string) {
  const task = await env.client.call("tasks.create", {
    title,
    goal: `${title}, as asked`,
    description: `${title}. ${marker}`,
    assignee: "vera",
  });
  await waitFor(() => env.core.store.threads.byTask(task.id).length > 0, "its work chat");
  const [chat] = env.core.store.threads.byTask(task.id);
  if (marker === "NOTE-CASE") {
    await waitFor(() => env.core.store.inputs.pending(chat?.id ?? "").length === 1, "owner question");
  } else {
    await env.settle(chat?.id ?? "");
  }
  return { task, chat: chat?.id ?? "" };
}

test("progress goes in the plan and an owner question creates one native card in the working session", async () => {
  const { task, chat } = await work("Count the shelves", "NOTE-CASE");
  assert.deepEqual(agentComments(task.thread_id), []);
  assert.equal(env.core.store.tasks.get(task.id)?.plan, "- [~] Count the shelves (half counted)");
  const inputs = env.core.store.inputs.pending(chat);
  assert.equal(inputs.length, 1);
  const cards = env.core.store.messages
    .list(chat)
    .flatMap((m) => m.parts)
    .filter((p) => p.type === "input");
  assert.equal(cards.length, 1);
  assert.match(JSON.stringify(cards), /Should I count the back room/);
  assert.ok(inputs[0]);
  await env.client.call("runs.respond", { input: inputs[0].id, text: "Only the shop floor." });
  await env.settle(chat);
  assert.equal(env.core.store.inputs.pending(chat).length, 0);
});

test("a helper answers whoever asked it instead of commenting on the task", async () => {
  const { task, chat } = await work("Fix the doors", "HELPER-CASE");
  assert.match(String(results.get("HELPER-CASE")), /The hinge on the back door is loose/);
  const [sub] = env.core.store.threads.sessions(chat);
  assert.ok(sub, "Scout was asked, once the rest of the plan was done");
  await env.settle(sub.id);
  assert.deepEqual(agentComments(task.thread_id), [], "nothing of the helper's on the task");
});

test("whoever works a task for the owner may ask a teammate mid-plan, recorded on the task", async () => {
  const { task, chat } = await work("Paint the hall", "MIDPLAN-CASE");
  assert.doesNotMatch(String(results.get("MIDPLAN-CASE")), /not asked/);
  const [sub] = env.core.store.threads.sessions(chat);
  assert.ok(sub, "Scout was asked");
  await env.settle(sub.id);
  const asked = env.core.store.tasks
    .events(task.id)
    .filter((e) => e.data.note === "asked Scout for: Which paint is best?");
  assert.deepEqual(
    asked.map((e) => [e.op, e.by]),
    [["update", "vera"]],
  );
});

test("whoever works a task in an outside app's chat is not given helpers mid-plan", async () => {
  const { task, chat } = await work("Paint the porch", "OUTSIDE-MIDPLAN-CASE");
  assert.match(String(results.get("OUTSIDE-MIDPLAN-CASE")), /not asked: you do this task.s work yourself/);
  assert.deepEqual(env.core.store.threads.sessions(chat), [], "no session opened");
  assert.ok(!env.core.store.tasks.events(task.id).some((e) => String(e.data.note ?? "").startsWith("asked ")));
});

test("whoever works a task may use a worker of its own mid-plan: help with the work, not another owner of it", async () => {
  const { chat } = await work("Fix the leak", "WORKER-CASE");
  assert.doesNotMatch(String(results.get("WORKER-CASE")), /not asked/);
  assert.equal(env.core.store.threads.sessions(chat).length, 1, "the worker's session opened");
});

test("a completed plan's report stays in its working session without a root echo", async () => {
  const { task, chat } = await work("Sweep the floor", "DONE-CASE");
  assert.deepEqual(agentComments(task.thread_id), []);
  const execution = env.core.store.runs.list(chat).find((r) => r.input?.origin.kind !== "task_continue");
  assert.ok(execution);
  assert.deepEqual(agentComments(chat, execution.id), ["Swept and checked: the floor is clean."]);
});

test("an answer in the working session preserves text around tool calls without a root echo", async () => {
  const { task, chat } = await work("Order paper", "BLANKS-CASE");
  assert.deepEqual(agentComments(task.thread_id), []);
  const execution = env.core.store.runs.list(chat).find((r) => r.input?.origin.kind !== "task_continue");
  assert.ok(execution);
  assert.deepEqual(agentComments(chat, execution.id), [
    "Checked the stock.@owner Should I order A4 or Letter paper for the office?",
  ]);
});

test("retired comment and tidy writes reject without deleting legacy owner or agent history", async () => {
  const store = env.core.store;
  const task = await env.client.call("tasks.create", { title: "Old noisy task", goal: "Kept short" });
  const notes = Array.from({ length: 16 }, (_, i) =>
    store.messages.add({
      thread_id: task.thread_id,
      author: { kind: "agent", id: "vera" },
      parts: [{ type: "text", text: `Progress ${i + 1}: still going.` }],
    }),
  );
  const owner = store.messages.add({
    thread_id: task.thread_id,
    author: { kind: "user" },
    parts: [{ type: "text", text: "Keep this in mind." }],
  });
  const before = await env.client.call("tasks.get", { task: task.id });
  await assert.rejects(
    env.client.call("tasks.tidy", {
      task: task.id,
      remove: [...notes.map((n) => n.id), owner.id],
      summary: "Sixteen progress notes: still going, nothing decided.",
    }),
    /read-only/,
  );
  await assert.rejects(env.client.call("tasks.comment", { task: task.id, text: "New comment" }), /read-only/);
  const after = await env.client.call("tasks.get", { task: task.id });
  assert.deepEqual(after.comments, before.comments, "all legacy words remain readable unchanged");
  assert.deepEqual(after.events, before.events, "rejections add no task history");
  assert.deepEqual(after.task, before.task, "rejections cannot mutate task state");
  assert.deepEqual(
    store.messages.list(task.thread_id, 100).map((m) => m.id),
    [...notes.map((n) => n.id), owner.id],
  );
});
