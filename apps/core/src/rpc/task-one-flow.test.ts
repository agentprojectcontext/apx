// A task has one chat, that of who works it, and the owner writes there however the task stands; one press puts
// someone on it when nobody is (DECISIONS.md#d-355).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

const heard: string[] = [];
const llm = scriptedLlm((req) => {
  heard.push(JSON.stringify(req.messages));
  return say("On it.");
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});
const store = () => env.core.store;
const now = (id: string) => {
  const task = store().tasks.get(id);
  assert.ok(task);
  return task;
};
const runs = (thread: string) => store().runs.list(thread, 50).length;

/** A task its agent worked and left the way `leave` says. */
async function worked(leave: Parameters<ReturnType<typeof store>["tasks"]["change"]>[1] = {}, assignee = "vera") {
  const task = await env.client.call("tasks.create", {
    title: "Check the photos",
    description: "All of them",
    assignee,
  });
  const work = await waitFor(
    () =>
      store()
        .threads.byTask(task.id)
        .find((t) => t.task_id),
    "its chat",
  );
  await env.settle(work.id);
  if (Object.keys(leave).length) store().tasks.change(task.id, leave, assignee);
  return { id: task.id, work: work.id };
}
async function writes(thread: string, text: string) {
  const sent = await env.client.call("threads.send", { thread, text });
  await env.settle(thread);
  return sent.run;
}

test("someone is on a task from the moment it is given", async () => {
  const { id } = await worked();
  assert.equal(now(id).view, "working");
});

test("writing to a stopped task lets it go on with those words", async () => {
  const { id, work } = await worked();
  await env.client.call("tasks.pause", { task: id, paused: true });
  const run = await writes(work, "go on, without the third one");
  assert.equal(store().runs.get(run.id)?.state, "completed");
  assert.equal(now(id).view, "working");
  assert.ok(heard.some((h) => h.includes("without the third one")));
});

test("writing to a delivered task sends it back to work, and to one left or scheduled puts it to work", async () => {
  for (const leave of [
    { status: "review" },
    { status: "backlog" },
    { status: "todo", start_at: new Date(Date.now() + 86_400_000).toISOString() },
  ]) {
    const { id, work } = await worked(leave);
    assert.notEqual(now(id).view, "working");
    await writes(work, "one more thing");
    assert.equal(now(id).view, "working", JSON.stringify(leave));
    assert.equal(now(id).start_at, undefined);
  }
});

test("writing to an ended task gets an answer and leaves it ended", async () => {
  const { id, work } = await worked();
  await env.client.call("tasks.close", { task: id, state: "done" });
  const run = await writes(work, "where did you leave the list?");
  assert.equal(store().runs.get(run.id)?.state, "completed");
  assert.equal(now(id).state, "done");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(store().runs.latestId(work), run.id, "nothing goes on after the answer");
});

test("it is the same when the super-agent works it", async () => {
  const { id, work } = await worked({}, "superagent");
  await env.client.call("tasks.pause", { task: id, paused: true });
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", about_task: id });
  assert.equal(chat.id, work, "its chat about the task is the one it works it in");
  await writes(work, "go on");
  assert.equal(now(id).paused_at, undefined);
});

test("an earlier stage's chat is to look at", async () => {
  const { id, work } = await worked();
  const next = store().threads.create({ kind: "loose", title: "Stage two", agent_ids: ["vera"], task_id: id });
  const { designateTaskSession } = await import("../domain/task-session.ts");
  designateTaskSession(store(), now(id), next.id);
  await assert.rejects(env.client.call("threads.send", { thread: work, text: "hello" }), /earlier part/);
  await writes(next.id, "hello");
});

test("the owner's first words to its agent open its chat and begin it, before its date too", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Send the summary",
    description: "To Acme",
    assignee: "vera",
    start_at: new Date(Date.now() + 86_400_000).toISOString(),
  });
  assert.equal(
    store()
      .threads.byTask(task.id)
      .filter((t) => t.task_id).length,
    0,
  );
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "vera", about_task: task.id });
  assert.equal(chat.task_id, task.id);
  await writes(chat.id, "start now, only this month");
  assert.equal(now(task.id).view, "working");
  const { primary_session } = await env.client.call("tasks.get", { task: task.id });
  assert.equal(primary_session?.id, chat.id);
});

test("one press puts its agent on a task nobody is on: left for later, or waiting for its date", async () => {
  const left = await worked({ status: "backlog" });
  assert.equal(now(left.id).view, "queued");
  const had = runs(left.work);
  await env.client.call("tasks.pause", { task: left.id, paused: false });
  await waitFor(() => runs(left.work) > had, "a new turn");
  assert.equal(now(left.id).view, "working");
  const said = store()
    .messages.list(left.work, 50)
    .flatMap((m) => m.parts);
  assert.ok(said.some((p) => p.type === "notice" && p.code === "task.resumed"));
  assert.ok(!said.some((p) => p.type === "text" && p.text.startsWith("Go on with this task")), "no raw order shown");

  const task = await env.client.call("tasks.create", {
    title: "Send the summary",
    description: "To Acme",
    assignee: "vera",
    start_at: new Date(Date.now() + 86_400_000).toISOString(),
  });
  await env.client.call("tasks.pause", { task: task.id, paused: false });
  await waitFor(
    () =>
      store()
        .threads.byTask(task.id)
        .some((t) => t.task_id),
    "its chat",
  );
  assert.equal(now(task.id).view, "working");
});

test("an idea with only a title begins when the owner gives it to an agent", async () => {
  const idea = await env.client.call("tasks.create", { title: "Photos for the Acme catalog" });
  assert.equal(now(idea.id).list, "ideas");
  await env.client.call("tasks.update", { task: idea.id, assignee: "vera" });
  const work = await waitFor(
    () =>
      store()
        .threads.byTask(idea.id)
        .find((t) => t.task_id),
    "its chat",
  );
  await env.settle(work.id);
  assert.equal(now(idea.id).view, "working");
  assert.ok(heard.some((h) => h.includes("Photos for the Acme catalog")));
});

test("opening an ended task again has its agent go on with it", async () => {
  const { id, work } = await worked();
  await env.client.call("tasks.close", { task: id, state: "done" });
  const had = runs(work);
  const open = await env.client.call("tasks.close", { task: id, state: "open" });
  assert.equal(open.view, "working");
  await waitFor(() => runs(work) > had, "a new turn");
  assert.ok(
    store()
      .messages.list(work, 50)
      .some((m) => m.parts.some((p) => p.type === "notice" && p.code === "task.reopened")),
  );
});

test("nobody but the owner opens a task's chat through what it is about", async () => {
  const { id } = await worked();
  const outside = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Other" });
  assert.notEqual(outside.id, HOME_THREAD_ID);
  const about = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", about_task: id });
  assert.equal(about.task_id, undefined, "with another agent it is a chat about it");
});
