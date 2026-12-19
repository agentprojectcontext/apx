// Helpers answer through delegation; retired comment consultations preserve their history without new writes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

for (const text of [
  "@scout is the first invoice paid?",
  "@scout and the second one?",
  "@scout and meanwhile this",
  "@vera go on with the summary, nothing waits on the owner.",
  "@scout hold the answer: review it",
]) {
  test(`retired comment consultation rejects ${JSON.stringify(text)} without changing existing conversations`, async () => {
    const env = await startCore({ llm: scriptedLlm(() => say("On it.")) });
    try {
      const task = await env.client.call("tasks.create", {
        title: "Invoice audit",
        description: "Audit the invoices.",
      });
      const store = env.core.store;
      const child = store.threads.create({
        kind: "a2a",
        title: "Legacy invoice consultation",
        agent_ids: ["scout"],
        parent_id: task.thread_id,
      });
      const question = store.messages.add({
        thread_id: task.thread_id,
        author: { kind: "user" },
        parts: [{ type: "text", text: "Legacy invoice question" }],
      });
      const answer = store.messages.add({
        thread_id: child.id,
        author: { kind: "agent", id: "scout" },
        parts: [{ type: "text", text: "The first invoice is paid." }],
      });
      const card = store.messages.add({
        thread_id: task.thread_id,
        author: { kind: "agent", id: "scout" },
        parts: [
          {
            type: "subthread",
            thread_id: child.id,
            agent_id: "scout",
            title: "Invoice question",
            state: "completed",
            summary: "The first invoice is paid.",
          },
        ],
      });
      const before = await env.client.call("tasks.get", { task: task.id });
      await assert.rejects(env.client.call("tasks.comment", { task: task.id, text }), /read-only/);
      const after = await env.client.call("tasks.get", { task: task.id });
      assert.deepEqual(after, before, "comments, task, events, usage and consultation history are unchanged");
      assert.deepEqual(store.messages.list(task.thread_id), [question, card]);
      assert.deepEqual(store.messages.list(child.id), [answer]);
      assert.deepEqual(store.threads.children(task.thread_id), [child.id]);
      assert.deepEqual(store.runs.list(child.id), [], "no old consultation is resumed");
      assert.deepEqual(store.runs.list(task.thread_id), []);
      assert.deepEqual(after.sessions, [], "a rejected mention cannot assign a responsible agent");
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}

test("a responsible agent delegates advice once, keeps ownership and hears the outcome in its own session", async () => {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  const llm = scriptedLlm(async (_req, { system, said, afterTool }) => {
    if (system.startsWith("You are Scout")) {
      started = true;
      await held;
      return say("Yes: the totals include taxes. @vera see the invoice.");
    }
    if (said.includes("<delegation_result")) return say("Thanks, going on.");
    if (!afterTool)
      return callTool("ask", "delegate", { agent: "scout", task: "Do the totals include taxes?", wait_s: 0 });
    return say("Waiting for Scout's answer.");
  });
  const env = await startCore({ llm });
  try {
    const store = env.core.store;
    const task = await env.client.call("tasks.create", {
      title: "Totals report",
      description: "Check the totals of the monthly report.",
      assignee: "vera",
    });
    await waitFor(() => started, "helper started");
    const session = store.threads.byTask(task.id).find((t) => t.agent_ids[0] === "vera");
    assert.ok(session);
    await env.settle(session.id);
    const children = store.threads.children(session.id);
    assert.equal(children.length, 1);
    const child = children[0];
    assert.ok(child);
    const asked = store.runs.list(child)[0];
    assert.equal(asked?.trigger, "a2a", "an agent asked, not the owner: no new budget window");
    assert.deepEqual(store.threads.children(task.thread_id), []);
    release?.();
    await env.settle(child);
    await waitFor(
      () =>
        store.runs.list(session.id).some((r) => r.input?.origin.kind === "delegation_result" && Boolean(r.ended_at)),
      "responsible agent hears advice",
    );
    const result = store.runs.list(session.id).find((r) => r.input?.origin.kind === "delegation_result");
    assert.ok(result);
    assert.match(result.input?.text ?? "", /totals include taxes/);
    const loaded = await env.client.call("threads.get", { thread: session.id });
    const cards = loaded.messages.flatMap((m) => m.parts).filter((p) => p.type === "subthread");
    assert.ok(cards.length);
    assert.ok(cards.every((p) => p.thread_id === child && p.state === "completed"));
    assert.match(JSON.stringify(cards), /totals include taxes/);
    assert.deepEqual(store.threads.children(child), [], "a helper's textual mention cannot ask someone else");
    assert.deepEqual(store.messages.list(task.thread_id), [], "no question, card or answer echoed to the legacy root");
    const detail = await env.client.call("tasks.get", { task: task.id });
    assert.equal(detail.task.assignee, "vera");
    assert.deepEqual(
      detail.sessions.map((s) => s.id),
      [session.id],
    );
    assert.ok(detail.usage.reduce((n, usage) => n + usage.runs, 0) >= 2, "delegated work contributes to task usage");
    const input = llm.calls
      .filter((c) => String(c.messages[0]?.content).startsWith("You are Vera"))
      .find((c) => String(c.messages.at(-1)?.content).includes("<delegation_result"));
    assert.doesNotMatch(String(input?.messages.at(-1)?.content), /goes back to Scout/);
    assert.ok(input, "outcome reaches the responsible agent's model");
  } finally {
    release?.();
    await env.core.close();
    await env.cleanup();
  }
});

test("a delegated teammate may propose the separate task it was asked for and tells its caller which task", async () => {
  const llm = scriptedLlm((_req, { system, afterTool }) => {
    if (system.startsWith("You are Scout"))
      return afterTool
        ? say("Opened the recount task.")
        : callTool("open", "task_create", {
            goal: "Done as asked",
            title: "Recount the totals",
            description: "Recount the monthly totals.",
            assignee: "superagent",
          });
    if (system.startsWith("You are Vera"))
      return afterTool
        ? say("Asked Scout.")
        : callTool("ask", "delegate", { agent: "scout", task: "Make a separate task for the recount." });
    return say("On it.");
  });
  const env = await startCore({ llm });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Recount",
      description: "Recount the monthly report.",
      assignee: "vera",
    });
    await waitFor(
      () => env.core.store.tasks.list({ limit: 100 }).some((t) => t.title === "Recount the totals"),
      "separate task opened",
    );
    const opened = env.core.store.tasks.list({ limit: 100 }).find((t) => t.title === "Recount the totals");
    assert.ok(opened);
    assert.equal(opened.created_by, "scout");
    assert.equal(opened.assignee, "superagent");
    // The owner did not ask for it in the helper's turn: it waits for them (DECISIONS.md#d-322).
    assert.equal(opened.proposed, true);
    await waitFor(
      () =>
        llm.calls
          .flatMap((c) => c.messages)
          .some((m) => m.role === "tool" && String(m.content).includes(`proposed ${opened.id}`)),
      "helper told to identify proposed work",
    );
    assert.equal(
      env.core.store.tasks.get(task.id)?.assignee,
      "vera",
      "creating separate work never hands over the original task",
    );
    assert.deepEqual(env.core.store.messages.list(task.thread_id), []);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("naming the task's own agent again while idle continues the responsible session", async () => {
  const env = await startCore({
    llm: scriptedLlm((_req, { said, afterTool }) => {
      if (said === "Wake Vera" && !afterTool)
        return callTool("wake", "task_update", {
          task: env.core.store.tasks.list({ limit: 100 }).find((t) => t.title === "Idle summary")?.id,
          assignee: "vera",
        });
      return say("On it.");
    }),
  });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Idle summary",
      description: "Draft the idle summary.",
      assignee: "vera",
    });
    await waitFor(() => env.core.store.threads.byTask(task.id).length > 0, "responsible session");
    const session = env.core.store.threads.byTask(task.id)[0];
    assert.ok(session);
    await env.settle(session.id);
    await env.client.call("threads.send", { thread: "home", text: "Wake Vera" });
    await env.settle("home");
    await waitFor(
      () =>
        env.core.store.runs
          .list(session.id)
          .some((r) => r.input?.origin.kind === "agent" && Boolean(r.input.origin.on_task)),
      "responsible agent continues",
    );
    assert.deepEqual(
      env.core.store.threads.byTask(task.id).map((s) => s.id),
      [session.id],
    );
    assert.deepEqual(env.core.store.threads.children(task.thread_id), []);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
