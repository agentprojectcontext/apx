import assert from "node:assert/strict";
import { test } from "node:test";
import { ApxError } from "@apx/protocol/client";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { manualTimers, waitFor } from "../testkit/platform.ts";
import { taskWords } from "../testkit/task-words.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const model = scriptedLlm((_, { afterTool, said }) =>
  afterTool || said.includes("Their answer:")
    ? say("Noted.")
    : callTool("choice", "ask_owner", { question: "Which draft should I use?" }),
);

test("closing a task retires the card in chat history and a new assignment can still be answered", async (t) => {
  const questions = new Set<string>();
  const env = await startCore({
    llm: scriptedLlm((_, { afterTool, said }) => {
      if (afterTool || said.includes("Their answer:") || questions.has(said) || questions.size === 2)
        return say("Noted.");
      questions.add(said);
      return callTool("choice", "ask_owner", { question: "Which draft should I use?" });
    }),
  });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const task = await env.client.call("tasks.create", {
    title: "Draft choice",
    description: "Ask which draft to use.",
    assignee: "superagent",
    status: "doing",
  });
  const findInput = async (except?: string) => {
    let found: Awaited<ReturnType<typeof pending>>[number] | undefined;
    const pending = async () => (await env.client.call("runs.pending", {})).inputs;
    await waitFor(async () => {
      found = (await pending()).find(({ id }) => id !== except);
      return Boolean(found);
    }, "pending task question");
    assert.ok(found);
    return found;
  };
  const old = await findInput();
  const updates: string[] = [];
  const unsub = env.core.bus.on((event) => {
    if (event.type !== "message.updated") return;
    for (const part of event.message.parts) {
      if (part.type === "input" && part.input_id === old.id) updates.push(part.state);
    }
  });
  t.after(unsub);
  await env.client.call("tasks.close", { task: task.id, state: "done" });
  const { messages } = await env.client.call("threads.get", { thread: old.thread_id });
  const card = messages
    .flatMap((message) => message.parts)
    .find((part) => part.type === "input" && part.input_id === old.id);
  assert.ok(card?.type === "input");
  assert.equal(card.state, "expired");
  assert.equal(card.prompt, old.prompt);
  assert.ok(updates.includes("expired"));
  assert.deepEqual((await env.client.call("runs.pending", {})).inputs, []);
  await assert.rejects(env.client.call("runs.respond", { input: old.id, text: "Old answer" }), (error: unknown) => {
    assert.ok(error instanceof ApxError);
    assert.equal(error.code, "conflict");
    assert.deepEqual(error.detail, { reason: "input_unavailable" });
    return true;
  });
  assert.equal(env.core.store.inputs.get(old.id)?.answer, undefined);
  await env.settle(old.thread_id);
  assert.equal(env.core.store.runs.get(old.run_id)?.state, "canceled");
  assert.equal(
    env.core.store.runs.list(old.thread_id).some((run) => run.input?.origin.kind === "input_answer"),
    false,
  );
  await env.client.call("tasks.close", { task: task.id, state: "open", rework: true, note: "Collect a fresh choice." });
  const fresh = await findInput(old.id);
  assert.equal(env.core.store.threads.get(fresh.thread_id)?.task_id, task.id);
  assert.equal((await env.client.call("runs.respond", { input: fresh.id, text: "New answer" })).state, "answered");
  await env.settle(fresh.thread_id);
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, false);
});

test("a turn preparing a confirmation cannot open it after the task closes", async (t) => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const env = await startCore({
    llm: scriptedLlm(async () => {
      entered.resolve();
      await release.promise;
      return callTool("approval", "ask_owner", { action: "Remove the draft from the review folder now?" });
    }),
  });
  t.after(async () => {
    release.resolve();
    await env.core.close();
    await env.cleanup();
  });
  const task = await env.client.call("tasks.create", {
    title: "Draft confirmation",
    description: "Request approval for the draft.",
    assignee: "superagent",
    status: "doing",
  });
  await entered.promise;
  const [thread] = env.core.store.threads.byTask(task.id).filter((th) => th.kind === "loose");
  assert.ok(thread);
  await env.client.call("tasks.close", { task: task.id, state: "done" });
  release.resolve();
  await env.settle(thread.id);
  assert.deepEqual((await env.client.call("runs.pending", {})).inputs, []);
  const { messages } = await env.client.call("threads.get", { thread: thread.id });
  assert.equal(
    messages.flatMap((m) => m.parts).some((p) => p.type === "input"),
    false,
  );
  assert.equal(env.core.store.runs.list(thread.id).at(-1)?.state, "canceled");
});

test("removing a task record retires the input even if the chat is kept", async (t) => {
  const env = await startCore({ llm: model });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const task = await env.client.call("tasks.create", {
    title: "Draft choice before removal",
    description: "Collect a decision.",
    assignee: "superagent",
    status: "doing",
  });
  const readPending = async () => (await env.client.call("runs.pending", {})).inputs[0];
  await waitFor(async () => Boolean(await readPending()), "pending before task removal");
  const old = await readPending();
  assert.ok(old);
  env.core.store.tasks.remove(task.id);
  await env.settle(old.thread_id);
  const { thread, messages } = await env.client.call("threads.get", { thread: old.thread_id });
  assert.notEqual(thread.state, "input-required");
  assert.ok(
    messages.some((m) => m.parts.some((p) => p.type === "input" && p.input_id === old.id && p.state === "expired")),
  );
  assert.deepEqual((await env.client.call("runs.pending", {})).inputs, []);
  assert.equal(env.core.store.runs.get(old.run_id)?.state, "canceled");
});

test("boot repairs cards that were still pending when an earlier core closed their task", async () => {
  const first = await startCore({ llm: model });
  let firstClosed = false;
  let next: Awaited<ReturnType<typeof startCore>> | undefined;
  try {
    const task = await first.client.call("tasks.create", {
      title: "Draft choice before restart",
      description: "Collect a decision.",
      assignee: "superagent",
      status: "doing",
    });
    const readPending = async () => (await first.client.call("runs.pending", {})).inputs[0];
    await waitFor(async () => Boolean(await readPending()), "pending before shutdown");
    const old = await readPending();
    assert.ok(old);
    await first.core.close();
    firstClosed = true;
    const db = openDb(first.home);
    try {
      const offline = createStore(db, createBus());
      offline.tasks.change(task.id, { state: "done", awaits_owner: false }, "owner");
      assert.equal(offline.inputs.get(old.id)?.state, "pending");
    } finally {
      db.close();
    }
    next = await startCore({ home: first.home, llm: model });
    const saved = await next.client.call("threads.get", { thread: old.thread_id });
    assert.ok(
      saved.messages
        .flatMap((m) => m.parts)
        .some((p) => p.type === "input" && p.input_id === old.id && p.state === "expired"),
    );
    assert.deepEqual((await next.client.call("runs.pending", {})).inputs, []);
    assert.equal(
      next.core.store.runs.list(old.thread_id).some((r) => r.input?.origin.kind === "input_answer"),
      false,
    );
  } finally {
    if (next) await next.core.close();
    if (!firstClosed) await first.core.close();
    await first.cleanup();
  }
});

test("the deadline closes a live card in the chat and Inbox without a restart, tap, or new turn", async (t) => {
  const inputTimers = manualTimers();
  let source = "";
  let asked = false;
  const llm = scriptedLlm((_, { afterTool, said }) => {
    if (afterTool) return say("Noted.");
    if (said === "Check the other chat") return callTool("read", "read_chat", { chat: source });
    if (said === "Find the other question") return callTool("search", "search_chats", { query: "Northwind brochure" });
    if (said.includes("Check this chat")) return say("I checked the current card.");
    if (!asked && said.includes("Brochure deadline")) {
      asked = true;
      return callTool("brochure", "ask_owner", { question: "Which draft of the Northwind brochure should I use?" });
    }
    return say("Ready.");
  });
  const env = await startCore({ llm, inputTimers });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const task = await env.client.call("tasks.create", {
    title: "Brochure deadline",
    description: "Ask which brochure draft to use.",
    assignee: "superagent",
    status: "doing",
  });
  const pending = () => env.client.call("runs.pending", {});
  await waitFor(async () => (await pending()).inputs.length === 1, "the task's question");
  const [input] = (await pending()).inputs;
  assert.ok(input);
  source = input.thread_id;
  const notice = async () =>
    (await env.client.call("notifications.list", {})).notifications.find((n) => n.ref === input.id);
  await waitFor(async () => Boolean(await notice()), "the question's Inbox notice");
  assert.equal((await notice())?.read_at, undefined);
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, true);
  inputTimers.tick(15 * 60_000);
  await env.settle(source);
  const runCount = env.core.store.runs.list(source).length;
  const justBefore = Date.parse(input.expires_at) - inputTimers.now() - 1;
  inputTimers.tick(justBefore);
  assert.equal((await pending()).inputs[0]?.id, input.id);
  assert.equal((await notice())?.read_at, undefined);

  inputTimers.tick(1);
  const chat = () => env.client.call("threads.get", { thread: source });
  assert.equal(env.core.store.inputs.get(input.id)?.state, "expired");
  assert.equal((await chat()).thread.state, "idle");
  assert.ok(
    (await chat()).messages.some((m) =>
      m.parts.some((p) => p.type === "input" && p.input_id === input.id && p.state === "expired"),
    ),
  );
  assert.ok((await notice())?.read_at, "Inbox no longer asks for attention");
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, false);
  assert.equal(env.core.store.tasks.get(task.id)?.state, "open");
  assert.equal(env.core.store.runs.list(source).length, runCount, "expiry is not an answer or a new turn");
  assert.deepEqual((await pending()).inputs, []);
  await assert.rejects(env.client.call("runs.respond", { input: input.id, text: "Blue" }), (error: unknown) => {
    assert.ok(error instanceof ApxError);
    assert.equal(error.code, "conflict");
    assert.deepEqual(error.detail, { reason: "input_unavailable" });
    return true;
  });

  for (const message of ["Check the other chat", "Find the other question"]) {
    const reader = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: message });
    await taskWords(env, { thread: reader.id, text: message });
    await env.settle(reader.id);
    const result = String(llm.calls.at(-1)?.messages.at(-1)?.content);
    assert.match(result, new RegExp(`Question ${input.id} (?:\\(expired\\)|is expired)`));
    assert.doesNotMatch(result, /question stays open/);
  }
  await taskWords(env, { thread: source, text: "Check this chat" });
  await env.settle(source);
  const history = llm.calls.at(-1)?.messages ?? [];
  assert.ok(history.some((m) => m.role === "tool" && m.content.includes(`${input.id} is expired`)));
  assert.ok(!history.some((m) => m.role === "tool" && m.content.includes("question stays open")));
});
