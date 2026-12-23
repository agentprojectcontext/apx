import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Task } from "@apx/protocol";
import { createLog } from "../log.ts";
import type { CallContext } from "../rpc/context.ts";
import { callTool, say, scriptedLlm, startCore, texts } from "./testkit.ts";

const project = "northwind";
const other = "acme";
const worker = "northwind-builder";
const orchestrator = "northwind-lead";
const llm = scriptedLlm((req, { system, said, afterTool }) => {
  const last = String(req.messages.at(-1)?.content);
  if (system.startsWith("You are Project lead")) {
    if (!afterTool)
      return callTool("prepare", "task_create", {
        goal: "Done as asked",
        title: "Coordinated delivery",
        description: "Prepare the delivery for review.",
      });
    return say(last);
  }
  if (said === "coordinate delivery, delegate it") {
    if (!afterTool)
      return callTool("coordinate", "delegate", {
        agent: orchestrator,
        project,
        task: "Create an unassigned task for delivery and return its id. I will assign it.",
      });
    if (req.messages.filter((m) => m.role === "tool").length === 1) {
      // The owner asked in this turn, so the lead's task is theirs and starts unassigned (DECISIONS.md#d-322).
      const id = /created (task_\w+)/.exec(last)?.[1];
      assert.ok(id, last);
      return callTool("assign", "task_update", { task: id, assignee: worker });
    }
    return say(last);
  }
  const wanted = /^(?:Ask Project builder\. )?create (.+)$/s.exec(said)?.[1];
  if (wanted) {
    if (afterTool) return say(last);
    const args = JSON.parse(wanted);
    return callTool("create", "task_create", args);
  }
  return say("Work received.");
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
  for (const id of [project, other]) env.core.store.projects.upsert({ id, name: id });
  for (const [id, name, parent] of [
    [orchestrator, "Project lead", undefined],
    [worker, "Project builder", orchestrator],
  ] as const)
    env.core.store.agents.upsertApc({
      id,
      name,
      parent,
      project_id: project,
      slug: id,
      role: "Engineering",
      prompt: "",
      extra: { orchestrator: id === orchestrator ? true : undefined },
    });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

async function chat(agent: string, project_id?: string) {
  return env.client.call("threads.create", { kind: "loose", agent_id: agent, project_id });
}
function context(agent: string, thread: string): CallContext {
  return {
    transport: "internal",
    role: "operator",
    actor: "agent",
    session: undefined,
    log: createLog("test", true),
    agent: { id: agent, thread_id: thread, run_id: "test" },
  };
}
async function ask(agent: string, text: string, project_id?: string) {
  const thread = await chat(agent, project_id);
  await env.client.call("threads.send", { thread: thread.id, text });
  const result = await env.settle(thread.id);
  return { thread, output: texts(result.messages).join("\n") };
}
const tasks = () => env.core.store.tasks.list({ limit: 200 });

function assertDestination(task: Task | undefined) {
  assert.ok(task);
  assert.equal(task.project_id, project);
  assert.equal(task.assignee, worker);
  assert.equal(env.core.store.threads.get(task.thread_id)?.project_id, project);
  const sessions = env.core.store.threads.byTask(task.id);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]?.project_id, project);
  assert.deepEqual(sessions[0]?.agent_ids, [worker]);
}

test("the global super-agent's task tool infers the assignee's project and starts the right agent", async () => {
  const { output } = await ask(
    "superagent",
    `Ask Project builder. create ${JSON.stringify({ title: "Direct delivery", goal: "Done as asked", description: "Prepare the delivery for review.", assignee: worker })}`,
  );
  assert.match(output, /starts on it now/);
  assertDestination(tasks().find((t) => t.title === "Direct delivery"));
});

test("the router uses the same destination rule, while the owner still chooses a project explicitly", async () => {
  const thread = await chat("superagent");
  const response = await env.core.dispatch(
    "tasks.create",
    { title: "Router delivery", description: "Prepare the delivery for review.", assignee: worker },
    context("superagent", thread.id),
    "router-create",
  );
  assert.equal(response.ok, true);
  assertDestination(tasks().find((t) => t.title === "Router delivery"));
  await assert.rejects(
    env.client.call("tasks.create", {
      title: "Owner global mismatch",
      description: "Prepare the delivery for review.",
      assignee: worker,
    }),
    /another project/,
  );
  const explicit = await env.client.call("tasks.create", {
    title: "Owner delivery",
    project,
    description: "Prepare the delivery for review.",
    assignee: worker,
  });
  assertDestination(explicit);
});

test("the global super-agent may explicitly choose a project for an unassigned task", async () => {
  await ask("superagent", `create ${JSON.stringify({ title: "Destination draft", project })}`);
  const task = tasks().find((t) => t.title === "Destination draft");
  assert.equal(task?.project_id, project);
  assert.equal(task?.assignee, undefined);
  const thread = await chat("superagent");
  for (const [title, destination, assignee] of [
    ["Explicit mismatch", other, worker],
    ["Missing destination", "missing-project", undefined],
    ["Missing assignee", project, "missing-agent"],
  ] as const) {
    const result = await env.core.dispatch(
      "tasks.create",
      { title, project: destination, assignee },
      context("superagent", thread.id),
      title,
    );
    assert.equal(result.ok, false);
    assert.ok(!tasks().some((t) => t.title === title));
  }
});

test("the owner's agents create a task in the project they name; an assignee of another project stays refused", async () => {
  for (const [agent, place] of [
    ["vera", undefined],
    [worker, other],
    ["superagent", other],
  ] as const) {
    const thread = await chat(agent, place);
    // Without a project the task stays in the chat's project, where the assignee does not work: a data rule.
    const implicit = `Implicit ${agent}`;
    const refused = await env.core.dispatch(
      "tasks.create",
      { title: implicit, description: "Prepare the delivery for review.", assignee: worker },
      context(agent, thread.id),
      implicit,
    );
    assert.equal(refused.ok, false);
    if (!refused.ok) {
      assert.equal(refused.error.code, "bad_request");
      assert.match(refused.error.message, /works in another project.*put the task in their project.*delegate/);
    }
    assert.ok(!tasks().some((t) => t.title === implicit));
    // Naming the assignee's project puts it there (DECISIONS.md#d-271).
    const named = `Named ${agent}`;
    const made = await env.core.dispatch(
      "tasks.create",
      { title: named, description: "Prepare the delivery for review.", assignee: worker, project },
      context(agent, thread.id),
      named,
    );
    assert.equal(made.ok, true, JSON.stringify(made));
    const task = tasks().find((t) => t.title === named);
    assert.equal(task?.project_id, project);
    assert.equal(task?.assignee, worker);
    // A task kept in another project still cannot go to an agent who does not work there.
    const own = await env.client.call("tasks.create", { title: `Unassigned ${agent}`, project: place });
    const assigned = await env.core.dispatch(
      "tasks.update",
      { task: own.id, assignee: worker },
      context(agent, thread.id),
      `assign-${agent}`,
    );
    assert.equal(assigned.ok, false);
    assert.equal(env.core.store.tasks.get(own.id)?.assignee, undefined);
  }
});

test("agents in an outside app's chat gain no cross-project creation or assignment", async () => {
  for (const [agent, place] of [
    ["vera", undefined],
    [worker, other],
    ["superagent", other],
  ] as const) {
    const thread = await chat(agent, place);
    env.core.store.threads.mergeContext(thread.id, { client: "external" });
    for (const explicit of [false, true]) {
      const title = `Refused ${agent} ${explicit}`;
      const result = await env.core.dispatch(
        "tasks.create",
        { title, description: "Prepare the delivery for review.", assignee: worker, ...(explicit ? { project } : {}) },
        context(agent, thread.id),
        title,
      );
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error.code, explicit ? "unauthorized" : "bad_request");
      if (!result.ok && explicit) assert.match(result.error.message, /only in its own project/);
      assert.ok(!tasks().some((t) => t.title === title));
    }
    const own = await env.client.call("tasks.create", { title: `Outside unassigned ${agent}`, project: place });
    const assigned = await env.core.dispatch(
      "tasks.update",
      { task: own.id, assignee: worker },
      context(agent, thread.id),
      `outside-assign-${agent}`,
    );
    assert.equal(assigned.ok, false);
    assert.equal(env.core.store.tasks.get(own.id)?.assignee, undefined);
  }
  const app = await chat("vera");
  env.core.store.threads.mergeContext(app.id, { client: "external" });
  await env.client.call("threads.send", {
    thread: app.id,
    text: `create ${JSON.stringify({ title: "Tool escape", goal: "Done as asked", description: "Prepare the delivery for review.", assignee: worker, project })}`,
  });
  const output = texts((await env.settle(app.id)).messages).join("\n");
  assert.match(output, /only in its own project/);
  assert.ok(!tasks().some((t) => t.title === "Tool escape"));
});

test("global unassigned tasks and same-project assignments keep their existing scope", async () => {
  for (const agent of ["superagent", "vera"]) {
    const title = `Global draft ${agent}`;
    await ask(agent, `create ${JSON.stringify({ title })}`);
    const task = tasks().find((t) => t.title === title);
    assert.ok(task);
    assert.equal(task.project_id, undefined);
    assert.equal(task.assignee, undefined);
  }
  await ask(
    worker,
    `create ${JSON.stringify({ title: "Local delivery", goal: "Done as asked", description: "Prepare the delivery for review.", assignee: worker, project })}`,
    project,
  );
  assertDestination(tasks().find((t) => t.title === "Local delivery"));
});

test("the super-agent can choose the project orchestrator to prepare the task, then assign it itself", async () => {
  const { thread } = await ask("superagent", "coordinate delivery, delegate it");
  const task = tasks().find((t) => t.title === "Coordinated delivery");
  assertDestination(task);
  assert.ok(task);
  assert.equal(task.created_by, orchestrator);
  const events = env.core.store.tasks.events(task.id);
  assert.equal(events[0]?.by, orchestrator);
  assert.ok(events.some((e) => e.by === "superagent" && e.op === "assign"));
  const children = env.core.store.threads.children(thread.id).flatMap((id) => env.core.store.threads.get(id) ?? []);
  assert.equal(children[0]?.project_id, project);
  assert.deepEqual(children[0]?.agent_ids, [orchestrator, "superagent"]);
});

test("an orchestrator answering in an outside app's chat still cannot start task work through the router", async () => {
  const a2a = (title: string) =>
    env.core.store.threads.create({
      kind: "a2a",
      title,
      agent_ids: [orchestrator, "superagent"],
      project_id: project,
    });
  const outside = a2a("Prepare delivery");
  env.core.store.threads.mergeContext(outside.id, { client: "external" });
  const result = await env.core.dispatch(
    "tasks.create",
    { title: "No chained work", description: "Prepare the delivery for review.", assignee: worker },
    context(orchestrator, outside.id),
    "no-chained-work",
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error.message, /answering.*start no task work/);
  assert.ok(!tasks().some((t) => t.title === "No chained work"));
  // Answering the owner's own agent, it may open the work it finds (DECISIONS.md#d-271).
  const owned = await env.core.dispatch(
    "tasks.create",
    { title: "Chained for the owner", description: "Prepare the delivery for review.", assignee: worker },
    context(orchestrator, a2a("Prepare delivery for the owner").id),
    "chained-for-owner",
  );
  assert.equal(owned.ok, true, JSON.stringify(owned));
  assert.equal(tasks().find((t) => t.title === "Chained for the owner")?.assignee, worker);
});

async function pages(ctx: CallContext, key: string): Promise<string[]> {
  const ids: string[] = [];
  let after: string | undefined;
  do {
    const response = await env.core.dispatch(
      "tasks.list",
      { project: other, exhaustive: true, limit: 1, ...(after ? { after } : {}) },
      ctx,
      `${key}-${after ?? "first"}`,
    );
    assert.equal(response.ok, true);
    if (!response.ok) break;
    const page = response.result as { tasks: Task[]; next_cursor: string | null };
    ids.push(...page.tasks.map((t) => t.id));
    after = page.next_cursor ?? undefined;
  } while (after);
  assert.equal(new Set(ids).size, ids.length);
  return ids;
}

test("exhaustive task pages keep an outside app's agent in its project; the owner's agent pages the one it names", async () => {
  const own = await env.client.call("tasks.create", { title: "Scoped page own", project });
  const foreign = await env.client.call("tasks.create", { title: "Scoped page foreign", project: other });
  const outside = await chat(worker, project);
  env.core.store.threads.mergeContext(outside.id, { client: "external" });
  const fenced = await pages(context(worker, outside.id), "outside-page");
  assert.ok(fenced.includes(own.id));
  assert.ok(!fenced.includes(foreign.id));
  const named = await pages(context(worker, (await chat(worker, project)).id), "owner-page");
  assert.ok(named.includes(foreign.id));
  assert.ok(!named.includes(own.id));
});
