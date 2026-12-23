import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../db/db.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

test("acceptance requires a legitimate assignee and starts work once even with fresh keys", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Reviewed.")) });
  try {
    const { project } = await env.client.call("projects.create", { name: "Northwind" });
    const wrong = await env.client.call("agents.create", {
      slug: "other-team",
      name: "Other team",
      project_id: project.id,
    });
    const archived = await env.client.call("agents.create", { slug: "former", name: "Former" });
    await env.client.call("agents.archive", { agent: archived.id });
    const task = await env.client.call("tasks.create", { title: "Review the draft", propose: true });
    const { id } = task;
    const snapshot = () => env.client.call("tasks.get", { task: id }).then((got) => got.task);
    const accept = (assignee?: string, description?: string) =>
      env.client.call("tasks.update", { task: id, proposed: false, assignee, description });
    await assert.rejects(accept(), /choose a responsible agent/);
    await assert.rejects(accept(wrong.id, "Read the draft."), /works in another project/);
    await assert.rejects(accept(archived.id, "Read the draft."), /responsible agent/);
    await assert.rejects(accept("scout", "   "), /describe what needs to be done/);
    await assert.rejects(
      env.client.call("tasks.update", {
        task: id,
        proposed: false,
        assignee: "scout",
        description: "Read the draft.",
        proposal_updated_at: "2020-01-01T00:00:00.000Z",
      }),
      /proposal changed/,
    );
    assert.deepEqual(await snapshot(), task, "invalid attempts do not change the proposal");
    assert.equal(env.core.store.threads.byTask(id).length, 0);

    const [accepted, repeated] = await Promise.all([
      accept("scout", "Read the draft."),
      accept("vera", "Do not replace the accepted assignment."),
    ]);
    assert.equal(accepted.proposed ?? repeated.proposed, undefined);
    const session = env.core.store.threads.byTask(id)[0];
    assert.ok(session);
    await env.settle(session.id);
    assert.equal(env.core.store.threads.byTask(id).length, 1);
    assert.equal(env.core.store.runs.list(session.id).filter((r) => r.trigger === "user").length, 1);
    assert.equal((await snapshot()).assignee, session.agent_ids[0]);
    assert.equal(repeated.updated_at, accepted.updated_at);
    assert.equal(repeated.assignee, accepted.assignee);
    assert.equal(repeated.description, accepted.description);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("accepting preassigned work keeps its eligible assignee without a second choice", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Reviewed.")) });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Read the export",
      description: "Check the totals.",
      assignee: "scout",
      propose: true,
      proposal_intent: "work",
    });
    assert.deepEqual(env.core.store.threads.byTask(task.id), []);
    const accepted = await env.client.call("tasks.update", { task: task.id, proposed: false });
    assert.equal(accepted.assignee, "scout");
    assert.equal(accepted.proposed, undefined);
    const [session] = env.core.store.threads.byTask(task.id);
    assert.ok(session);
    await env.settle(session.id);
    assert.equal(session.agent_ids[0], "scout");
    assert.equal(env.core.store.threads.byTask(task.id).length, 1);
    assert.equal(env.core.store.runs.list(session.id).filter((r) => r.trigger === "user").length, 1);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a capture only saves; an older unassigned proposal requires a deliberate save or assignment", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("No work for a capture.")) });
  try {
    const create = (title: string) =>
      env.client.call("tasks.create", { title, propose: true, proposal_intent: "capture" });
    const capture = await create("Save a draft for later");
    const accept = (task: string, save_proposal?: true) =>
      env.client.call("tasks.update", { task, proposed: false, save_proposal });
    await assert.rejects(
      env.client.call("tasks.update", { task: capture.id, proposed: false, assignee: "scout" }),
      /a capture has no assignee/,
    );
    assert.equal((await accept(capture.id)).proposal_intent, "capture");
    assert.equal(env.core.store.threads.byTask(capture.id).length, 0);

    const old = await create("An older unassigned draft");
    // Simulate a pre-migration row: no persisted proposal intent.
    const db = openDb(env.home);
    try {
      db.prepare("UPDATE tasks SET proposal_intent = NULL WHERE id = ?").run(old.id);
    } finally {
      db.close();
    }
    await assert.rejects(accept(old.id), /choose a responsible agent/);
    const saved = await accept(old.id, true);
    assert.equal(saved.proposed, undefined);
    assert.equal(saved.proposal_intent, "capture");
    assert.equal(env.core.store.threads.byTask(old.id).length, 0);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("the agent asks for a responsible choice in chat and only then accepts", async () => {
  let proposal = "";
  const env = await startCore({
    llm: scriptedLlm((_req, { system, said, afterTool }) => {
      if (system.startsWith("You are Scout")) return say("Started once.");
      if (afterTool) return say("I read the result.");
      return callTool("accept", "task_update", {
        task: proposal,
        accept: true,
        ...(said.includes("Scout") ? { assignee: "scout" } : {}),
      });
    }),
  });
  try {
    const t = await env.client.call("tasks.create", {
      title: "Check the brief",
      description: "Read the draft.",
      propose: true,
    });
    proposal = t.id;
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: "What about the brief?" });
    await env.settle(chat.id);
    assert.equal(env.core.store.tasks.get(proposal)?.proposed, true, "a question is not a yes: it leaves the card");
    await env.client.call("threads.send", { thread: chat.id, text: "Yes, accept that proposal." });
    await env.settle(chat.id);
    assert.equal(env.core.store.tasks.get(proposal)?.proposed, true);
    assert.equal(env.core.store.threads.byTask(proposal).length, 0);
    await env.client.call("threads.send", { thread: chat.id, text: "Yes, accept it with Scout responsible." });
    await env.settle(chat.id);
    assert.equal(env.core.store.tasks.get(proposal)?.proposed, undefined);
    assert.equal(env.core.store.threads.byTask(proposal).length, 1);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("an internal trigger cannot accept on the owner's behalf even for the global super-agent", async () => {
  let proposal = "";
  const env = await startCore({
    llm: scriptedLlm((_req, { afterTool }) =>
      afterTool ? say("Finished.") : callTool("accept", "task_update", { task: proposal, accept: true }),
    ),
  });
  try {
    const t = await env.client.call("tasks.create", {
      title: "Check the proof",
      description: "Read the draft.",
      assignee: "scout",
      propose: true,
    });
    proposal = t.id;
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const run = env.core.engine.admit({
      thread_id: chat.id,
      agent_id: "superagent",
      trigger: "user",
      text: "Review waiting proposals.",
      origin: { kind: "user", task_assignment: { task: t.id, id: "fixture-assignment" } },
    });
    await env.settle(chat.id);
    const step = env.core.store.runs.steps(run.id).find(({ tool }) => tool === "task_update");
    assert.ok(step);
    assert.match(step.result ?? "", /only the owner accepts/);
    assert.equal(env.core.store.tasks.get(proposal)?.proposed, true);
    assert.equal(env.core.store.threads.byTask(proposal).length, 0);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
