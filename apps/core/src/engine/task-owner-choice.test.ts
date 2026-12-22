// The owner creates or schedules a proposed task from its card with a model and a mode of their own: the task's turns
// run on that model, its mode never writes further than its project allows, and only the owner sets either
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Task } from "@apx/protocol";
import { ApxClient } from "@apx/protocol/client";
import { createLog } from "../log.ts";
import type { CallContext } from "../rpc/context.ts";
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
/** A call made by `agent` from one of its turns in `thread`. */
const asAgentIn = (agent: string, thread: string): CallContext => ({
  role: "operator",
  actor: "agent",
  transport: "internal",
  session: undefined,
  log: createLog("test", true),
  agent: {
    id: agent,
    thread_id: thread,
    run_id: env.core.store.runs.list(thread, 1)[0]?.id ?? "run_test",
  },
});
let keys = 0;
const byAgent = async (agent: string, thread: string, method: "tasks.update" | "tasks.close", params: object) => {
  const r = await env.core.dispatch(method, params, asAgentIn(agent, thread), `agent-${++keys}`);
  if (!r.ok) throw new Error(r.error.message);
  return r.result as Task;
};
/** A proposal accepted with `mode`, and its session once its first turn ended. */
async function acceptedWith(title: string, mode: "total" | "plan") {
  const task = await propose(title);
  await env.client.call("tasks.update", { task: task.id, proposed: false, mode });
  const [session] = env.core.store.threads.byTask(task.id);
  assert.ok(session);
  await env.settle(session.id);
  return { task, session };
}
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
  // A Flow's event acts for no one in person: refused too.
  const flow = await env.core.dispatch(
    "tasks.update",
    { task: task.id, mode: "total" },
    {
      role: "operator",
      actor: "human",
      transport: "internal",
      session: undefined,
      log: createLog("test", true),
      flowEvent: { flow: "flow_test", event: "evt_test" },
    },
    "flow-mode",
  );
  assert.equal(flow.ok, false);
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

test("an agent that re-scopes a task drops a mode looser than its own; a stricter one stays", async () => {
  const loose = await acceptedWith("Tidy the inbox", "total");
  const retitled = await byAgent("scout", loose.session.id, "tasks.update", {
    task: loose.task.id,
    title: "Tidy the inbox and the archive",
  });
  assert.equal(retitled.mode, undefined, "the owner's Total was for the task as it was");
  assert.equal(modeIn("scout", loose.session.id), "auto");
  const strict = await acceptedWith("Read the logs", "plan");
  const kept = await byAgent("scout", strict.session.id, "tasks.update", {
    task: strict.task.id,
    goal: "Know why it failed",
  });
  assert.equal(kept.mode, "plan");
  // Its agent writing the plan re-scopes nothing: the mode stays.
  const planned = await acceptedWith("Sort the photos", "total");
  const same = await byAgent("scout", planned.session.id, "tasks.update", {
    task: planned.task.id,
    plan: "- [ ] Sort",
  });
  assert.equal(same.mode, "total");
});

test("an agent reopening a task for rework drops a looser mode", async () => {
  const { task, session } = await acceptedWith("Write the summary", "total");
  await env.client.call("tasks.close", { task: task.id, state: "done" });
  const reopened = await byAgent("scout", session.id, "tasks.close", {
    task: task.id,
    state: "open",
    rework: true,
    note: "Shorter, please.",
  });
  assert.equal(reopened.state, "open");
  assert.equal(reopened.mode, undefined);
});

test("once a task is closed, its mode holds only where it is stricter than the agent's own", async () => {
  const loose = await acceptedWith("Check the backups", "total");
  const strict = await acceptedWith("Check the restores", "plan");
  await env.client.call("tasks.close", { task: loose.task.id, state: "done" });
  await env.client.call("tasks.close", { task: strict.task.id, state: "done" });
  assert.equal(modeIn("scout", loose.session.id), "auto", "Total ends with the task");
  assert.equal(modeIn("scout", strict.session.id), "plan");
});

test("a model or mode sent again once accepted is kept, not dropped", async () => {
  const task = await propose("Label the tickets");
  await env.client.call("tasks.update", { task: task.id, proposed: false });
  const again = await env.client.call("tasks.update", {
    task: task.id,
    proposed: false,
    mode: "plan",
    model_choice: { model: "fake/fake-2", router: false },
  });
  assert.equal(again.mode, "plan");
  assert.deepEqual(again.model_choice, { model: "fake/fake-2", router: false });
  // A plain retry changes nothing.
  const retry = await env.client.call("tasks.update", { task: task.id, proposed: false });
  assert.equal(retry.mode, "plan");
});

test("a helper works in its task's mode, and made the owner's it never keeps a looser one", async () => {
  const { session } = await acceptedWith("Map the folders", "total");
  const helper = env.core.store.threads.create({
    kind: "a2a",
    title: "Scout → Vera: list them",
    agent_ids: ["vera", "scout"],
    parent_id: session.id,
    session: "folders",
  });
  assert.equal(modeIn("vera", helper.id), "total", "the owner's pick reaches its helpers");
  const promoted = await env.client.call("sessions.promote", { thread: helper.id });
  assert.equal(env.core.store.threads.context(promoted.id).kept_mode, undefined);
  assert.equal(modeIn("vera", promoted.id), "auto", "Total never carries over");
  const strict = await acceptedWith("Map the drives", "plan");
  const careful = env.core.store.threads.create({
    kind: "a2a",
    title: "Scout → Vera: list the drives",
    agent_ids: ["vera", "scout"],
    parent_id: strict.session.id,
    session: "drives",
  });
  const kept = await env.client.call("sessions.promote", { thread: careful.id });
  assert.equal(modeIn("vera", kept.id), "plan", "a stricter pick stays with it");
});

test("a scheduled start of an accepted proposal runs as the owner's order, on the owner's model and mode", async () => {
  const work = env.core.store.threads.create({ kind: "loose", title: "Plans", agent_ids: ["superagent"] });
  const asker = env.core.store.runs.create({
    thread_id: work.id,
    agent_id: "superagent",
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Plan the week" },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  env.core.store.runs.setState(asker, "completed", undefined, { reason: "normal" });
  const r = await env.core.dispatch(
    "tasks.create",
    { title: "Send the digest", description: "Send the weekly digest.", assignee: "scout", propose: true },
    asAgentIn("superagent", work.id),
    "propose-digest",
  );
  assert.ok(r.ok, r.ok ? "" : r.error.message);
  const task = r.result as Task;
  assert.equal(task.proposed, true);
  const start = new Date(Date.now() + 7_200_000);
  await env.client.call("tasks.update", {
    task: task.id,
    proposed: false,
    start_at: start.toISOString(),
    model_choice: { model: "fake/fake-2", router: false },
    mode: "total",
  });
  const [run] = startScheduled(env.core.store, env.core.engine.admit, new Date(start.getTime() + 60_000));
  assert.ok(run, "the clock starts it");
  assert.equal(run.trigger, "user");
  assert.notEqual(run.input?.origin.kind, "agent", "the owner's order, not the proposer's");
  await env.settle(run.thread_id);
  assert.equal(llm.calls.at(-1)?.models[0], "fake/fake-2");
  assert.equal(modeIn("scout", run.thread_id), "total");
});
