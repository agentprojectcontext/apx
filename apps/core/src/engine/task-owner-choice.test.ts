// The owner creates or schedules a proposed task from its card with a model and a mode of their own: the task's turns
// run on that model, its mode never writes further than its project allows, and only the owner sets either
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { createPermissions } from "./permissions.ts";
import { startScheduled } from "./task-work.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const llm = scriptedLlm(() => say("On it."));
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const propose = (title: string, extra: { project?: string; assignee?: string } = {}) =>
  env.client.call("tasks.create", {
    title,
    description: `${title}, carefully.`,
    assignee: extra.assignee ?? "scout",
    propose: true,
    proposal_intent: "work",
    ...(extra.project ? { project: extra.project } : {}),
  });
const modeIn = (agent: string, thread: string) => {
  const record = env.core.store.agents.get(agent);
  assert.ok(record);
  return createPermissions({ store: env.core.store, home: "" }).agentIn(record, thread).autonomy;
};

test("accepting with a model and a mode keeps them on the task, and its turns run on them", async () => {
  const task = await propose("Read the export");
  const accepted = await env.client.call("tasks.update", {
    task: task.id,
    proposed: false,
    proposal_updated_at: task.updated_at,
    model_choice: { model: "fake/fake-2", router: false },
    mode: "total",
  });
  assert.deepEqual(accepted.model_choice, { model: "fake/fake-2", router: false });
  assert.equal(accepted.mode, "total");
  const [session] = env.core.store.threads.byTask(task.id);
  assert.ok(session);
  await env.settle(session.id);
  assert.equal(llm.calls.at(-1)?.models[0], "fake/fake-2", "the task's model wins over the agent's");
  assert.equal(modeIn("scout", session.id), "total", "the owner's mode, looser than the agent's own");
  // Cleared, its turns go back to the agent's own.
  const cleared = await env.client.call("tasks.update", { task: task.id, model_choice: null, mode: null });
  assert.equal(cleared.model_choice, undefined);
  assert.equal(cleared.mode, undefined);
  assert.equal(modeIn("scout", session.id), "auto");
});

test("a task's mode never writes further than its project allows, now and when the project changes", async () => {
  const { project } = await env.client.call("projects.create", { name: "Northwind" });
  await env.client.call("projects.update", { project: project.id, autonomy: "manual" });
  const agent = await env.client.call("agents.create", { slug: "northwind-dev", name: "Dev", project_id: project.id });
  const task = await propose("Fix the totals", { project: project.id, assignee: agent.id });
  const accepted = await env.client.call("tasks.update", { task: task.id, proposed: false, mode: "total" });
  assert.equal(accepted.mode, "manual", "kept to the project's write");
  const [session] = env.core.store.threads.byTask(task.id);
  assert.ok(session);
  assert.equal(modeIn(agent.id, session.id), "manual");
  // A stricter mode stays as picked.
  await env.client.call("tasks.update", { task: task.id, mode: "plan" });
  assert.equal(modeIn(agent.id, session.id), "plan");
  // The project kept to reading later caps a mode picked before.
  await env.client.call("tasks.update", { task: task.id, mode: "manual" });
  await env.client.call("projects.update", { project: project.id, autonomy: "plan" });
  assert.equal(modeIn(agent.id, session.id), "plan");
});

test("only the owner sets a task's model or mode: an agent and an outside app are refused", async () => {
  const task = await propose("Check the invoices");
  const asAgent = new ApxClient({ url: env.core.url, actor: "agent" });
  await assert.rejects(
    asAgent.call("tasks.update", { task: task.id, model_choice: { model: "fake/fake-2", router: false } }),
    /only the owner picks/,
  );
  await assert.rejects(asAgent.call("tasks.update", { task: task.id, mode: "total" }), /only the owner picks/);
  const made = await env.client.call("clients.create", { name: "Test client", scopes: ["chat"] });
  const outside = new ApxClient({ url: env.core.url, clientToken: made.token });
  await assert.rejects(outside.call("tasks.update", { task: task.id, mode: "total" }));
  const now = (await env.client.call("tasks.get", { task: task.id })).task;
  assert.equal(now.mode, undefined);
  assert.equal(now.model_choice, undefined);
  // A model nothing can run is refused when it is picked.
  await assert.rejects(
    env.client.call("tasks.update", { task: task.id, model_choice: { model: "nowhere/none", router: false } }),
  );
});

test("accepting with a start time ahead schedules the task instead of starting it now", async () => {
  const task = await propose("Rotate the keys");
  const start = new Date(Date.now() + 3_600_000);
  const accepted = await env.client.call("tasks.update", {
    task: task.id,
    proposed: false,
    start_at: start.toISOString(),
    model_choice: { model: "fake/fake-2", router: false },
  });
  assert.equal(accepted.proposed, undefined);
  assert.ok(accepted.start_at);
  assert.equal(env.core.store.threads.byTask(task.id).length, 0, "nothing started on accept");
  const admit = env.core.engine.admit;
  assert.deepEqual(startScheduled(env.core.store, admit, new Date(start.getTime() - 60_000)), []);
  assert.equal(startScheduled(env.core.store, admit, new Date(start.getTime() + 60_000)).length, 1);
  const [session] = env.core.store.threads.byTask(task.id);
  assert.ok(session);
  await env.settle(session.id);
  assert.equal(llm.calls.at(-1)?.models[0], "fake/fake-2");
});
