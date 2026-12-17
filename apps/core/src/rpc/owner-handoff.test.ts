import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Origin } from "../domain/runs.ts";
import { ownerOrdered, ownerSaid } from "../domain/task-asked.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import type { CallContext } from "./context.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({
    llm: scriptedLlm((_req, ctx) => {
      if (ctx.afterTool) return say("Recorded.");
      if (ctx.said === "Repair the export.")
        return callTool("handoff", "delegate", { agent: "scout", task: "Investigate the export." });
      if (ctx.said.includes("Investigate the export."))
        return callTool("unrelated", "task_create", {
          title: "Unrelated research",
          description: "Research another product.",
        });
      return say("Ready.");
    }),
  });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

function fixture(
  options: {
    external?: boolean;
    targetExternal?: boolean;
    origin?: Origin;
    self?: boolean;
    assigned?: boolean;
    source?: { engine?: string; parent_id?: string; channel?: { id: string; conversation: string } };
  } = {},
) {
  const { store } = env.core;
  const source = store.threads.create({
    kind: "loose",
    title: "Owner request",
    agent_ids: ["superagent"],
    ...options.source,
  });
  if (options.external) store.threads.mergeContext(source.id, { client: "outside" });
  const message = store.messages.add({
    thread_id: source.id,
    author: { kind: "user" },
    parts: [{ type: "text", text: "Repair the export." }],
  });
  const run = store.runs.create({
    thread_id: source.id,
    agent_id: "superagent",
    trigger: "user",
    input: {
      origin: options.origin ?? {
        kind: "user",
        message_id: message.id,
        ...(options.assigned ? { task_assignment: { task: "task_example", id: "assignment_example" } } : {}),
      },
      text: "Repair the export.",
    },
    deadline_at: "9999-01-01T00:00:00Z",
  });
  store.runs.setState(run, "completed");
  const recipient = options.self ? "superagent" : "scout";
  const target = store.threads.create({
    kind: "a2a",
    title: "Export helper",
    agent_ids: [recipient, "superagent"],
    parent_id: source.id,
  });
  if (options.targetExternal) store.threads.mergeContext(target.id, { client: "outside" });
  const delegation = store.runs.create({
    thread_id: target.id,
    agent_id: recipient,
    trigger: "a2a",
    parent_run_id: run.id,
    depth: 1,
    input: {
      origin: { kind: "agent", id: "superagent", name: "Coordinator", thread_id: source.id, run_id: run.id },
      text: "Investigate the export.",
    },
    deadline_at: "9999-01-01T00:00:00Z",
  });
  store.runs.setState(delegation, "completed");
  const params = {
    title: "Repair the export",
    description: "Fix the verified export and add regression tests.",
    assignee: recipient,
    owner_handoff: { source_run: run.id, delegation_run: delegation.id },
  };
  assert.ok(run.input);
  assert.ok(delegation.input);
  return {
    source,
    run: { ...run, input: run.input },
    delegation: { ...delegation, input: delegation.input },
    target,
    message,
    params,
  };
}

const agentCtx = (f: ReturnType<typeof fixture>): CallContext => ({
  role: "operator",
  actor: "agent",
  transport: "internal",
  session: undefined,
  log: createLog("test", true),
  agent: { id: "scout", thread_id: f.target.id, run_id: f.delegation.id },
});

test("the owner deliberately creates one exact task without elevating the delegated turn", async () => {
  const { store } = env.core;
  const source = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: source.id, text: "An unrelated earlier request." });
  await env.settle(source.id);
  const sent = await env.client.call("threads.send", { thread: source.id, text: "Repair the export." });
  await env.settle(source.id);
  const child = store.runs.children(sent.run.id).find((r) => r.agent_id === "scout");
  assert.ok(child);
  await env.settle(child.thread_id);
  assert.equal(ownerOrdered(store, child.id, child.thread_id), false);
  assert.equal(ownerSaid(store, child.id), false);
  const unrelated = store.runs.steps(child.id).find((s) => s.tool === "task_create");
  assert.ok(unrelated);
  assert.match(unrelated.result ?? "", /^proposed /);
  const params = {
    title: "Repair verified export",
    description: "Fix export and regression tests.",
    assignee: "scout",
    owner_handoff: { source_run: sent.run.id, delegation_run: child.id },
  };
  const task = await env.client.call("tasks.create", params, "owner-verified-task");
  const retry = await env.client.call("tasks.create", params, "owner-verified-task");
  assert.equal(retry.id, task.id);
  assert.equal(task.title, params.title);
  assert.equal(task.description, params.description);
  assert.equal(task.assignee, params.assignee);
  assert.equal(task.asked?.at(-1)?.message_id, sent.message.id);
  assert.equal(task.asked?.at(-1)?.thread_id, source.id);
  assert.deepEqual(
    task.asked?.map((word) => word.text),
    ["Repair the export."],
  );
  assert.equal(Boolean(task.proposed), false);
  const work = store.threads.byTask(task.id);
  assert.equal(work.length, 1);
  const session = work[0];
  assert.ok(session);
  await env.settle(session.id);
  const assignments = () =>
    store.runs
      .list(session.id)
      .filter((r) => r.input?.origin && "task_assignment" in r.input.origin && r.input.origin.task_assignment);
  assert.equal(assignments().length, 1);
  for (const patch of [
    {},
    { title: "Unrelated task" },
    { description: "Other work" },
    { assignee: "superagent" },
    { priority: "high" as const },
    { tags: [] },
  ]) {
    await assert.rejects(
      env.client.call("tasks.create", { ...params, ...patch }),
      /already been used|verified recipient/,
    );
  }
  assert.equal(store.threads.byTask(task.id).length, 1);
  assert.equal(assignments().length, 1);
});

for (const reason of [
  "external",
  "target external",
  "self",
  "unlinked",
  "quote",
  "chain",
  "other source",
  "stale",
  "working",
  "step limit",
  "deadline",
  "continued child",
] as const) {
  test(`owner task handoff rejects ${reason} before creating work`, async () => {
    const { store } = env.core;
    const f = fixture({
      external: reason === "external",
      targetExternal: reason === "target external",
      self: reason === "self",
      ...(reason === "unlinked" ? { origin: { kind: "user" } as Origin } : {}),
      ...(reason === "quote" || reason === "chain"
        ? { origin: { kind: "agent", id: "scout", name: "Helper", thread_id: "quoted", run_id: "quoted" } as Origin }
        : {}),
    });
    if (reason === "other source") f.params.owner_handoff.source_run = fixture().run.id;
    if (reason === "working") store.runs.setState(f.delegation, "working");
    if (reason === "step limit" || reason === "deadline")
      store.runs.setState(f.delegation, "completed", undefined, {
        reason: reason === "step limit" ? "step_limit" : "deadline",
      });
    if (reason === "continued child") {
      assert.ok(f.delegation.input);
      const continuation = store.runs.create({
        thread_id: f.target.id,
        agent_id: f.delegation.agent_id,
        trigger: "a2a",
        parent_run_id: f.run.id,
        input: { ...f.delegation.input, continues: f.delegation.id },
        deadline_at: "9999-01-01T00:00:00Z",
      });
      store.runs.setState(continuation, "completed");
      f.params.owner_handoff.delegation_run = continuation.id;
    }
    if (reason === "stale") {
      const newer = store.runs.create({
        thread_id: f.target.id,
        agent_id: "scout",
        trigger: "a2a",
        input: f.delegation.input,
        deadline_at: "9999-01-01T00:00:00Z",
      });
      store.runs.setState(newer, "completed");
    }
    const count = store.tasks.list({ limit: 500 }).length;
    await assert.rejects(env.client.call("tasks.create", f.params), /could not be verified|delegation changed/);
    assert.equal(store.tasks.list({ limit: 500 }).length, count);
    assert.equal(store.settings.get(`task_handoff:${f.run.id}`), undefined);
    if (reason === "working") store.runs.setState(f.delegation, "completed");
  });
}

test("agents and outside apps cannot approve even the exact spec, nor accept proposals", async () => {
  const f = fixture();
  const base = agentCtx(f);
  for (const ctx of [
    base,
    { ...base, actor: "human" as const },
    { ...base, agent: undefined, client: { id: "outside", name: "Outside", scopes: ["chat" as const] } },
  ]) {
    const rejected = await env.core.dispatch("tasks.create", f.params, ctx, crypto.randomUUID());
    assert.equal(rejected.ok, false);
  }
  const proposal = env.core.store.tasks.create({
    title: "Unrelated proposal",
    status: "todo",
    proposed: true,
    thread_id: env.core.store.threads.create({ kind: "task", title: "Proposal", agent_ids: ["scout"] }).id,
    by: "scout",
  });
  const rejected = await env.core.dispatch(
    "tasks.update",
    { task: proposal.id, proposed: false },
    base,
    crypto.randomUUID(),
  );
  assert.equal(rejected.ok, false);
  assert.equal(env.core.store.tasks.get(proposal.id)?.proposed, true);
});

test("a rejected spec does not consume the receipt; concurrent fresh keys create at most once", async () => {
  const f = fixture();
  for (const patch of [
    { assignee: "superagent" },
    { description: "" },
    { propose: true },
    { proposal_intent: "capture" as const },
    { source_message: f.message.id },
  ]) {
    await assert.rejects(
      env.client.call("tasks.create", { ...f.params, ...patch }),
      /verified recipient|explicit description/,
    );
    assert.equal(env.core.store.settings.get(`task_handoff:${f.run.id}`), undefined);
  }
  const results = await Promise.allSettled([
    env.client.call("tasks.create", f.params),
    env.client.call("tasks.create", f.params),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  const another = storeAnotherDelegation(f);
  await assert.rejects(
    env.client.call("tasks.create", {
      ...f.params,
      owner_handoff: { source_run: f.run.id, delegation_run: another.id },
    }),
    /already been used/,
  );
});

test("deleting the task does not make its original owner request reusable", async () => {
  const f = fixture();
  const task = await env.client.call("tasks.create", f.params);
  await env.client.call("tasks.delete", { task: task.id });
  assert.equal(env.core.store.tasks.get(task.id), undefined);
  await assert.rejects(env.client.call("tasks.create", f.params), /already been used/);
  assert.ok(env.core.store.settings.get(`task_handoff:${f.run.id}`));
});

test("a real external protocol message cannot become an authenticated original owner source", async () => {
  const { store } = env.core;
  const f = fixture();
  const ctx: CallContext = {
    role: "operator",
    actor: "agent",
    transport: "internal",
    session: undefined,
    log: createLog("test", true),
  };
  const reply = await env.core.dispatch(
    "threads.send",
    { thread: f.source.id, text: "Repair the export." },
    ctx,
    crypto.randomUUID(),
  );
  assert.equal(reply.ok, true);
  if (!reply.ok) return;
  const sent = reply.result as { run: { id: string } };
  await env.settle(f.source.id);
  const delegation = store.runs.create({
    thread_id: f.target.id,
    agent_id: "scout",
    trigger: "a2a",
    parent_run_id: sent.run.id,
    input: {
      origin: { kind: "agent", id: "superagent", name: "Coordinator", thread_id: f.source.id, run_id: sent.run.id },
      text: "Investigate the export.",
    },
    deadline_at: "9999-01-01T00:00:00Z",
  });
  store.runs.setState(delegation, "completed");
  await assert.rejects(
    env.client.call("tasks.create", {
      ...f.params,
      owner_handoff: { source_run: sent.run.id, delegation_run: delegation.id },
    }),
    /could not be verified/,
  );
});

function storeAnotherDelegation(f: ReturnType<typeof fixture>) {
  const { store } = env.core;
  const target = store.threads.create({
    kind: "a2a",
    title: "Fresh helper",
    agent_ids: ["scout", "superagent"],
    parent_id: f.source.id,
  });
  const run = store.runs.create({
    thread_id: target.id,
    agent_id: "scout",
    trigger: "a2a",
    parent_run_id: f.run.id,
    input: f.delegation.input,
    deadline_at: "9999-01-01T00:00:00Z",
  });
  store.runs.setState(run, "completed");
  return run;
}

for (const reason of [
  "archived",
  "channel",
  "engine",
  "task assignment",
  "task chat",
  "nested",
  "external parent",
  "superseded source",
  "inactive recipient",
  "imported",
] as const) {
  test(`original source rejects ${reason}`, async () => {
    const { store } = env.core;
    const parent =
      reason === "nested" || reason === "external parent"
        ? fixture({ external: reason === "external parent" }).source
        : undefined;
    const f = fixture({
      assigned: reason === "task assignment",
      source: {
        ...(parent ? { parent_id: parent.id } : {}),
        ...(reason === "engine" ? { engine: "claude" } : {}),
        ...(reason === "channel" ? { channel: { id: "telegram_example", conversation: "owner" } } : {}),
      },
    });
    if (reason === "archived") store.threads.arrange(f.source.id, { archived: true });
    if (reason === "imported")
      store.threads.mergeContext(f.source.id, { imported: { engine: "claude", session: "example" } });
    if (reason === "task chat")
      store.tasks.create({ title: "Source task", status: "todo", thread_id: f.source.id, by: "owner" });
    if (reason === "inactive recipient") store.agents.archive("scout");
    if (reason === "superseded source") {
      const newer = store.runs.create({
        thread_id: f.source.id,
        agent_id: "superagent",
        trigger: "user",
        input: f.run.input,
        deadline_at: "9999-01-01T00:00:00Z",
      });
      store.runs.setState(newer, "completed");
      assert.equal(store.runs.latestId(f.source.id), newer.id);
    }
    try {
      await assert.rejects(env.client.call("tasks.create", f.params), /could not be verified|delegation changed/);
      assert.equal(store.settings.get(`task_handoff:${f.run.id}`), undefined);
    } finally {
      if (reason === "inactive recipient") store.agents.unarchive("scout");
    }
  });
}
