// Task work stays in its responsible session; helpers answer their caller and outsiders keep their fences.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";
import { agentTools } from "./agents.ts";
import { type ToolContext, ToolFailed } from "./types.ts";

const CASES = ["PROGRESS-CASE", "HELPER-CASE", "DONE-CASE"];
const llm = scriptedLlm((req, { system, said }) => {
  const tools = req.messages.filter((m) => m.role === "tool").length;
  if (system.startsWith("You are Scout")) return say("The hinge on the back door is loose.");
  const latest = req.messages.findLast((m) => m.role === "user" && /Task task_\w+:/.test(String(m.content)));
  const task = /Task (task_\w+):/.exec(String(latest?.content ?? ""))?.[1] ?? "";
  const marker = CASES.find((c) => (env?.core.store.tasks.get(task)?.description ?? "").includes(c));
  if (system.startsWith("You are Vera") && marker === "PROGRESS-CASE") {
    if (tools === 0) return callTool("p0", "plan", { steps: "- [~] Count the shelves\n- [ ] Review the count" });
    if (tools === 1)
      return callTool("p1", "plan", {
        steps: "- [~] Count the shelves (Half the shelves counted.)\n- [ ] Review the count",
      });
    return say("Half the shelves counted.");
  }
  if (system.startsWith("You are Vera") && marker === "DONE-CASE") {
    if (tools === 0) return callTool("d0", "plan", { steps: "- [x] Sort the mail\n- [x] Check the sorting" });
    return say("Mail sorted by floor.\n\nThe parcels wait at reception.");
  }
  if (system.startsWith("You are Vera") && marker === "HELPER-CASE") {
    if (tools === 0) return callTool("h0", "plan", { steps: "- [~] Fix the doors\n- [ ] Review them" });
    if (tools === 1)
      return callTool("h1", "delegate", { agent: "scout", task: "Look at the back door hinge.", wait_s: 0 });
    return say("Fixing.");
  }
  // An owner's chat: "steps: [...]" runs those tool calls in order.
  if (said.startsWith("steps: ")) {
    const steps = JSON.parse(said.slice(7)) as { name: string; args: object }[];
    const next = steps[tools];
    return next ? callTool(`c${tools}`, next.name, next.args) : say("done");
  }
  return say("ok");
});

let env: Awaited<ReturnType<typeof startCore>>;
let acme = "";
let northwind = "";
before(async () => {
  env = await startCore({ llm });
  acme = (await env.client.call("projects.create", { name: "Acme" })).project.id;
  northwind = (await env.client.call("projects.create", { name: "Northwind" })).project.id;
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

/** Every tool call of the chat's turns, with its state and result. */
const stepsOf = (thread: string) => env.core.store.runs.list(thread).flatMap((r) => env.core.store.runs.steps(r.id));

async function owner(steps: { name: string; args: object }[], o: { project?: string; app?: boolean } = {}) {
  const thread = await env.client.call("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    project_id: o.project,
  });
  if (o.app) env.core.store.threads.mergeContext(thread.id, { client: "external" });
  await env.client.call("threads.send", { thread: thread.id, text: `steps: ${JSON.stringify(steps)}` });
  await env.settle(thread.id);
  return stepsOf(thread.id);
}

async function work(title: string, marker: string) {
  const task = await env.client.call("tasks.create", {
    title,
    goal: `${title}, as asked`,
    description: `${title}. ${marker}`,
    assignee: "vera",
  });
  await waitFor(() => env.core.store.threads.byTask(task.id).length > 0, "its work chat");
  const [chat] = env.core.store.threads.byTask(task.id);
  await env.settle(chat?.id ?? "");
  return { task, chat: chat?.id ?? "" };
}

const agentComments = (thread: string) =>
  env.core.store.messages.list(thread, 100).filter((m) => m.author.kind === "agent");

test("from one project's chat, another project's tasks are listed and changed, and the result says where", async () => {
  const theirs = await env.client.call("tasks.create", { title: "Northwind stock count", project: northwind });
  const [list, update] = await owner(
    [
      { name: "task_list", args: { project: "Northwind" } },
      { name: "task_update", args: { task: theirs.id, due_at: "2030-10-05T09:00:00Z" } },
    ],
    { project: acme },
  );
  assert.equal(list?.state, "ok");
  assert.match(list?.result ?? "", /^project Northwind:\n[\s\S]*Northwind stock count/);
  assert.equal(update?.state, "ok");
  assert.match(update?.result ?? "", /This task is in project Northwind\./);
  assert.equal(env.core.store.tasks.get(theirs.id)?.due_at, "2030-10-05T09:00:00.000Z");
});

test("an outside app's chat lists and changes only its own project's tasks", async () => {
  const theirs = await env.client.call("tasks.create", { title: "Northwind private", project: northwind });
  const [list, update] = await owner(
    [
      { name: "task_list", args: { project: "Northwind" } },
      { name: "task_update", args: { task: theirs.id, due_at: "2030-10-05T09:00:00Z" } },
    ],
    { project: acme, app: true },
  );
  assert.match(list?.result ?? "", /lists only its own project's tasks/);
  assert.doesNotMatch(list?.result ?? "", /Northwind private/);
  // Refused by its check, before any step runs.
  assert.notEqual(update?.state, "ok");
  assert.match(String(llm.calls.at(-1)?.messages.at(-1)?.content), /own project's tasks/);
  assert.equal(env.core.store.tasks.get(theirs.id)?.due_at, undefined);
});

test("retired task comment tools cannot write even when called repeatedly in one turn", async () => {
  const task = await env.client.call("tasks.create", { title: "Order paper", project: acme });
  const steps = await owner(
    [
      { name: "task_comment", args: { task: task.id, text: "Ordered A4 paper." } },
      { name: "task_comment", args: { task: task.id, text: "It arrives on Friday." } },
    ],
    { project: acme },
  );
  assert.deepEqual(steps, [], "removed tools never become executable steps");
  assert.match(String(llm.calls.at(-1)?.messages.at(-1)?.content), /unknown tool.*task_comment/);
  assert.deepEqual(agentComments(task.thread_id), []);
  assert.equal(env.core.store.tasks.events(task.id).filter((e) => e.op === "comment").length, 0);
});

test("progress from the responsible agent stays in its session and plan, not a comment", async () => {
  const { task, chat } = await work("Count the shelves", "PROGRESS-CASE");
  const updates = stepsOf(chat).filter((s) => s.tool === "plan");
  assert.deepEqual(
    updates.map((s) => s.state),
    ["ok", "ok"],
  );
  assert.match(JSON.stringify(env.core.store.messages.list(chat)), /Half the shelves counted/);
  assert.match(
    env.core.store.tasks.get(task.id)?.plan ?? "",
    /- \[~\] Count the shelves \(Half the shelves counted\.\)/,
  );
  assert.equal(agentComments(task.thread_id).length, 0);
});

test("with the plan done, the report stays in the working session, not the plan's last step or root", async () => {
  const { task, chat } = await work("Sort the mail", "DONE-CASE");
  assert.deepEqual(
    stepsOf(chat).map((s) => s.tool),
    ["plan"],
  );
  assert.deepEqual(agentComments(task.thread_id), []);
  const report = agentComments(chat)
    .flatMap((m) => m.parts)
    .filter((p) => p.type === "text");
  assert.ok(report.some((p) => p.text === "Mail sorted by floor.\n\nThe parcels wait at reception."));
  assert.doesNotMatch(env.core.store.tasks.get(task.id)?.plan ?? "", /parcels/);
});

test("mid-plan, the task's agent may ask a teammate; the task records it, and the helper's words go in its answer", async () => {
  const done = await work("Fix the doors", "HELPER-CASE");
  const asked = stepsOf(done.chat).find((s) => s.tool === "delegate");
  assert.equal(asked?.state, "ok");
  assert.doesNotMatch(asked?.result ?? "", /not asked/);
  const history = env.core.store.tasks.events(done.task.id);
  assert.ok(history.some((e) => /asked Scout for: Look at the back door hinge\./.test(String(e.data.note ?? ""))));
  const [sub] = env.core.store.threads.sessions(done.chat);
  assert.ok(sub, "Scout was asked");
  await env.settle(sub.id);
  assert.deepEqual(stepsOf(sub.id), []);
  assert.match(JSON.stringify(agentComments(sub.id)), /The hinge on the back door is loose/);
  assert.match(JSON.stringify(env.core.store.messages.list(done.chat)), /The hinge on the back door is loose/);
  assert.equal(agentComments(done.task.thread_id).length, 0);
});

test("an outside app's task chat still keeps mid-plan help out", async () => {
  const { store } = env.core;
  const task = await env.client.call("tasks.create", { title: "Paint the hall", project: acme });
  store.tasks.change(task.id, { assignee: "vera", plan: "- [~] Paint the hall\n- [ ] Review it" }, "owner");
  const thread = store.threads.create({
    kind: "loose",
    title: "Paint",
    agent_ids: ["vera"],
    project_id: acme,
    task_id: task.id,
  });
  store.threads.mergeContext(thread.id, { client: "external" });
  const delegate = agentTools(store).find((t) => t.name === "delegate");
  let delegated = false;
  const ctx = {
    agent: store.agents.get("vera") as AgentRecord,
    thread: store.threads.get(thread.id) as Thread,
    run: { id: "run_absent", thread_id: thread.id },
    signal: new AbortController().signal,
    delegate: async () => {
      delegated = true;
      return "sent";
    },
  } as unknown as ToolContext;
  await assert.rejects(delegate?.run({ agent: "scout", task: "Which paint?" }, ctx) ?? Promise.reject(), (e) => {
    assert.ok(e instanceof ToolFailed);
    return /not asked/.test(e.message);
  });
  assert.equal(delegated, false);
});
