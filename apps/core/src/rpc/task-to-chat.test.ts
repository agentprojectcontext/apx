// The work of a task is for the owner to look at; to go on with it themselves they take it to a chat of theirs, and the
// task stays stopped with all it did (DECISIONS.md#d-331).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ApxError } from "@apx/protocol/client";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { hatsProject } from "../engine/hats.test-support.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

const inputs: string[] = [];
let update: Record<string, unknown> | undefined;
let hold: PromiseWithResolvers<void> | undefined;
let held = false;
const llm = scriptedLlm(async (req, { said, afterTool }) => {
  const turn = String(req.messages.findLast((m) => m.role === "user")?.content ?? "");
  inputs.push(turn);
  if (afterTool) return say("done");
  if (turn.includes("[about a task]") && update) return callTool("u", "task_update", update);
  if (said.includes("Slow work") && hold && !held) {
    held = true;
    await hold.promise;
  }
  return say("Fourteen photos are blurry. The list is ready.");
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

async function worked(title = "Check the photos") {
  const task = await env.client.call("tasks.create", { title, description: title, assignee: "vera" });
  const { primary_session } = await env.client.call("tasks.get", { task: task.id });
  assert.ok(primary_session);
  await env.settle(primary_session.id);
  return { id: task.id, work: primary_session.id };
}
const textOf = (messages: Array<{ parts: Array<{ type: string; text?: string }> }>) =>
  messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))).join("\n");

test("while a task goes on the owner writes to who works it, and the task keeps their words", async () => {
  const { id, work } = await worked();
  const { run } = await env.client.call("threads.send", { thread: work, text: "leave the third one out" });
  await env.settle(work);
  assert.equal(env.core.store.runs.get(run.id)?.agent_id, "vera");
  assert.ok(inputs.some((text) => text.includes("leave the third one out")));
  const { task } = await env.client.call("tasks.get", { task: id });
  assert.equal(task.asked?.at(-1)?.text, "leave the third one out");
  const old = env.core.store.tasks.get(id)?.thread_id ?? "";
  await assert.rejects(env.client.call("threads.send", { thread: old, text: "hello" }), /to look at/);
  await env.client.call("tasks.pause", { task: id, paused: true });
  await assert.rejects(env.client.call("threads.send", { thread: work, text: "hello" }), /to look at/);
});

test("a delivered task's work is read, not written in", async () => {
  const { id, work } = await worked();
  await env.client.call("tasks.update", { task: id, status: "review" });
  const { thread } = await env.client.call("threads.get", { thread: work });
  assert.equal(thread.owner_writes, false);
  const before = env.core.store.runs.list(work).length;
  const old = env.core.store.tasks.get(id)?.thread_id ?? "";
  for (const chat of [work, old])
    await assert.rejects(env.client.call("threads.send", { thread: chat, text: "do it differently" }), /to look at/);
  const asked = env.core.store.messages.add({
    thread_id: work,
    author: { kind: "user" },
    parts: [{ type: "text", text: "earlier words" }],
  });
  await assert.rejects(env.client.call("threads.rewind", { thread: work, message: asked.id }), /to look at/);
  assert.equal(env.core.store.runs.list(work).length, before, "no turn started");
});

test("going on with it in Chats stops the task, keeps its work and opens a chat of the owner's", async () => {
  const { id, work } = await worked();
  const messages = env.core.store.messages.list(work, 50).length;
  const chat = await env.client.call("tasks.to_chat", { task: id });
  assert.equal(chat.owner_writes, true);
  assert.equal(chat.task_id, undefined, "it is not the task's");
  assert.equal(chat.from_task, id);
  assert.equal(chat.title, "Check the photos");
  assert.deepEqual(chat.agent_ids, ["vera"]);
  assert.ok((await env.client.call("threads.list", {})).threads.some((t) => t.id === chat.id));
  const opened = await env.client.call("threads.get", { thread: chat.id });
  assert.match(textOf(opened.messages), /Fourteen photos are blurry/, "it opens with where the work stood");

  const detail = await env.client.call("tasks.get", { task: id });
  assert.ok(detail.task.paused_at);
  assert.equal(detail.task.state, "open");
  assert.equal(detail.primary_session?.id, work);
  assert.equal(env.core.store.messages.list(work, 50).length, messages, "nothing is taken from the task");

  await env.client.call("threads.send", { thread: chat.id, text: "Show me the blurry ones" });
  await env.settle(chat.id);
  assert.match(inputs.at(-1) ?? "", /Fourteen photos are blurry/, "its first turn is told what was done");
  assert.match(inputs.at(-1) ?? "", new RegExp(`task ${id}, which is stopped`));
  await env.client.call("threads.send", { thread: chat.id, text: "And the rest" });
  await env.settle(chat.id);
  assert.doesNotMatch(inputs.at(-1) ?? "", /which is stopped/, "only its first turn");
});

test("pressing it again opens the same chat, until the task works again", async () => {
  const { id, work } = await worked();
  const first = await env.client.call("tasks.to_chat", { task: id });
  assert.equal((await env.client.call("tasks.to_chat", { task: id })).id, first.id);
  await env.client.call("tasks.pause", { task: id, paused: false });
  await env.settle(work);
  const next = await env.client.call("tasks.to_chat", { task: id });
  assert.notEqual(next.id, first.id, "the first one does not know what was done since");
  assert.ok(env.core.store.tasks.get(id)?.paused_at);
});

test("a task at work is stopped first; a finished one stays finished", async () => {
  hold = Promise.withResolvers<void>();
  const task = await env.client.call("tasks.create", {
    title: "Slow work",
    description: "Slow work",
    assignee: "vera",
  });
  await waitFor(() => held, "the task is at work");
  try {
    const pressed = env.client.call("tasks.to_chat", { task: task.id });
    const again = env.client.call("tasks.to_chat", { task: task.id });
    await waitFor(() => Boolean(env.core.store.tasks.get(task.id)?.paused_at), "it is told to stop");
    hold.resolve();
    const chat = await pressed;
    assert.equal(chat.from_task, task.id);
    assert.equal((await again).id, chat.id, "two presses while it stops open one chat");
    const { primary_session } = await env.client.call("tasks.get", { task: task.id });
    assert.equal(env.core.store.threads.busy([primary_session?.id ?? ""]), false);
  } finally {
    hold.resolve();
    hold = undefined;
  }
  const done = await worked();
  await env.client.call("tasks.close", { task: done.id, state: "done" });
  const chat = await env.client.call("tasks.to_chat", { task: done.id });
  assert.equal(env.core.store.tasks.get(done.id)?.state, "done");
  assert.equal(env.core.store.tasks.get(done.id)?.paused_at ?? null, null);
  await env.client.call("threads.send", { thread: chat.id, text: "One more thing" });
  await env.settle(chat.id);
  assert.match(inputs.at(-1) ?? "", /which is finished/);
});

test("a task nobody worked has nothing to go on with, and it is not stopped", async () => {
  const task = await env.client.call("tasks.create", { title: "Some day" });
  await assert.rejects(
    env.client.call("tasks.to_chat", { task: task.id }),
    (e: ApxError) => (e.detail as { reason?: string }).reason === "no_work",
  );
  assert.equal(env.core.store.tasks.get(task.id)?.paused_at ?? null, null);
});

test("a task whose agent is gone is refused before anything stops", async () => {
  const { id } = await worked();
  env.core.store.agents.archive("vera");
  try {
    await assert.rejects(
      env.client.call("tasks.to_chat", { task: id }),
      (e: ApxError) => (e.detail as { reason?: string }).reason === "agent_inactive",
    );
    assert.equal(env.core.store.tasks.get(id)?.paused_at ?? null, null);
  } finally {
    env.core.store.agents.unarchive("vera");
  }
});

test("what the owner writes about a task from Home reaches who works it, waiting or not", async () => {
  const { id, work } = await worked();
  update = { task: id, awaits_owner: false };
  try {
    await env.client.call("threads.send", { thread: HOME_THREAD_ID, text: "Leave the prices alone", about_task: id });
    await env.settle(HOME_THREAD_ID);
    await env.settle(work);
  } finally {
    update = undefined;
  }
  const said = env.core.store.messages.list(work, 50).filter((m) => m.author.kind === "user");
  assert.match(textOf(said), /Leave the prices alone/);
  assert.ok(
    env.core.store.runs.list(work).some((r) => r.input?.text === "Leave the prices alone"),
    "and it goes on with it",
  );
});

test("a task whose agent left nothing written opens the chat with where the task stands", async () => {
  const { id, work } = await worked("Order the samples");
  const { store } = env.core;
  store.messages.drop(
    work,
    store.messages.list(work, 50).map((m) => m.id),
  );
  store.tasks.change(id, { summary: "Two of five samples ordered." }, "vera");
  const chat = await env.client.call("tasks.to_chat", { task: id });
  const { messages } = await env.client.call("threads.get", { thread: chat.id });
  assert.equal(textOf(messages), "Two of five samples ordered.");
  assert.equal(chat.preview, "Two of five samples ordered.");
});

test("only what was said comes along, not the steps, the cards nor the notices of that turn", async () => {
  const { id, work } = await worked("Print the labels");
  const { store } = env.core;
  store.messages.add({
    thread_id: work,
    author: { kind: "agent", id: "vera" },
    parts: [
      { type: "text", text: "Half are printed." },
      { type: "notice", level: "info", code: "run.canceled", text: "Canceled." },
    ],
  });
  const chat = await env.client.call("tasks.to_chat", { task: id });
  const { messages } = await env.client.call("threads.get", { thread: chat.id });
  assert.deepEqual(
    messages.flatMap((m) => m.parts),
    [{ type: "text", text: "Half are printed." }],
  );
});

test("a command left running, or words a stopped task keeps for later, hold nothing back", async () => {
  const { store, engine } = env.core;
  const done = await worked("Serve the preview");
  await env.client.call("tasks.close", { task: done.id, state: "done" });
  const job = store.jobs.create({ thread_id: done.work, title: "dev server", cwd: ".", background: true });
  assert.equal((await env.client.call("tasks.to_chat", { task: done.id })).from_task, done.id);
  assert.equal(store.jobs.get(job.id)?.state, "working", "it is not touched");

  const stopped = await worked("Count the stock");
  await env.client.call("tasks.pause", { task: stopped.id, paused: true });
  const kept = engine.admit({
    thread_id: stopped.work,
    agent_id: "vera",
    trigger: "a2a",
    origin: { kind: "agent", id: "superagent", name: "Roby", thread_id: HOME_THREAD_ID, run_id: "run_1" },
    text: "Twelve boxes arrived",
  });
  assert.equal(kept.state, "queued");
  assert.equal((await env.client.call("tasks.to_chat", { task: stopped.id })).from_task, stopped.id);
  assert.equal(store.runs.get(kept.id)?.state, "queued", "it still waits for the task to go on");
});

test("the chat they have opens even when that agent is gone, and it is newer than all the task did", async () => {
  const { id } = await worked("Pack the boxes");
  const { store } = env.core;
  const chat = await env.client.call("tasks.to_chat", { task: id });
  assert.ok(store.threads.byTask(id).every((t) => t.updated_at <= (chat.created_at ?? "")));
  store.agents.archive("vera");
  try {
    assert.equal((await env.client.call("tasks.to_chat", { task: id })).id, chat.id);
  } finally {
    store.agents.unarchive("vera");
  }
});

test("a task of an agent that became a hat goes on with the project's one agent, that hat on", async () => {
  const h = await hatsProject();
  try {
    const task = await h.call("tasks.create", {
      title: "Landing copy",
      description: "Write it",
      assignee: h.writer,
      project: h.project,
    });
    const work = (await h.call("tasks.get", { task: task.id })).primary_session?.id ?? "";
    await h.env.settle(work);
    await h.call("tasks.close", { task: task.id, state: "done" });
    await h.apply();
    const chat = await h.call("tasks.to_chat", { task: task.id });
    assert.deepEqual(
      [chat.agent_ids, chat.hat, chat.from_task, chat.owner_writes],
      [[h.lead], h.writer, task.id, true],
    );
    await h.send(chat.id, "Shorter, please");
    assert.equal(h.store.runs.list(chat.id, 1)[0]?.state, "completed");
  } finally {
    await h.close();
  }
});
