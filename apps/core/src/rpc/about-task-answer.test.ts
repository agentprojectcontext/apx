// The owner answers a task from Home (threads.send about_task): what of it reaches the task.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { bindTaskInput } from "../domain/task-input-wait.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

const QUESTION = "Which cover goes on the catalog?";
const read: string[] = [];
const results: string[] = [];
let args: Record<string, unknown> | undefined;
const llm = scriptedLlm((req, { said, afterTool }) => {
  if (afterTool) {
    results.push(String(req.messages.at(-1)?.content ?? ""));
    return say("done");
  }
  const turn = String(req.messages.findLast((m) => m.role === "user")?.content ?? "");
  if (turn.includes("[about a task]")) {
    read.push(turn);
    if (args) return callTool("c1", "task_update", args);
    return say("ok");
  }
  // Asked once: the turn that hears the answer goes on.
  if (
    said.includes("Question test") &&
    !req.messages.some((m) => /Their answer|owner answered/.test(String(m.content)))
  )
    return callTool("q1", "ask_owner", { question: QUESTION });
  if (said.includes("Approval test"))
    return callTool("a1", "ask_owner", { action: "Delete the folder with the old photos." });
  return say("noted");
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

async function asking() {
  const task = await env.client.call("tasks.create", {
    title: "Question test",
    description: "Renew the Acme catalog.",
    assignee: "superagent",
    status: "doing",
  });
  const pending = () => env.core.store.threads.byTask(task.id).flatMap((t) => env.core.store.inputs.pending(t.id));
  await waitFor(() => pending().length > 0, "the task's question");
  return { id: task.id, pending };
}
async function fromHome(task: string, text: string, update?: Record<string, unknown>) {
  args = update && { task, ...update };
  results.length = 0;
  await env.client.call("threads.send", { thread: HOME_THREAD_ID, text, about_task: task });
  await env.settle(HOME_THREAD_ID);
  args = undefined;
}
/** The step where Home's agent touched the task, as the owner sees it. */
async function lastStep() {
  const { messages } = await env.client.call("threads.get", { thread: HOME_THREAD_ID });
  const step = messages.flatMap((m) => m.parts).findLast((p) => p.type === "tool");
  assert.ok(step?.type === "tool");
  return step;
}
const words = async (task: string) =>
  ((await env.client.call("tasks.get", { task })).task.asked ?? []).map((a) => a.text).join("\n");

test("Home's turn reads the question the task is waiting on", async () => {
  const t = await asking();
  await fromHome(t.id, "what do you need from me?");
  assert.match(read.at(-1) ?? "", /waiting for the owner/);
  assert.ok((read.at(-1) ?? "").includes(QUESTION), read.at(-1));
});

for (const [name, update] of [
  ["the brief", { description: "Renew the Acme catalog with the workshop cover." }],
  ["the summary", { summary: "The owner picked a cover." }],
  ["the wait", { awaits_owner: false }],
] as const)
  test(`the owner's own words stay on the task when Home's agent changes ${name}`, async () => {
    const t = await asking();
    await fromHome(t.id, "the workshop one, but without the logo", update);
    assert.match(await words(t.id), /the workshop one, but without the logo/);
  });

test("an answer given in Home ends the task's wait", async () => {
  const t = await asking();
  await fromHome(t.id, "the workshop one, but without the logo", { awaits_owner: false });
  const now = env.core.store.tasks.get(t.id);
  assert.equal(now?.awaits_owner, false);
  assert.equal(t.pending().length, 0);
});

test("the owner's words stay on the task even when Home's agent only talks", async () => {
  const t = await asking();
  await fromHome(t.id, "the workshop one, but without the logo");
  assert.match(await words(t.id), /the workshop one, but without the logo/);
});

test("a stopped task goes on when the owner says so about it", async () => {
  const task = await env.client.call("tasks.create", { title: "Count stock", description: "Count", assignee: "vera" });
  await env.settle(env.core.store.threads.byTask(task.id)[0]?.id ?? "");
  await env.client.call("tasks.pause", { task: task.id, paused: true });
  assert.ok(env.core.store.tasks.get(task.id)?.paused_at);
  await fromHome(task.id, "go on", { paused: false });
  assert.equal(env.core.store.tasks.get(task.id)?.paused_at ?? null, null);
});

test("the task gets the owner's words exactly, and the step says which, whatever the agent wrote of them", async () => {
  const t = await asking();
  const input = t.pending()[0]?.id ?? "";
  const said = "The workshop one,  but WITHOUT the logo…\nand no border";
  await fromHome(t.id, said, { awaits_owner: false, summary: "The owner wants the logo big." });
  assert.equal(env.core.store.inputs.get(input)?.answer, said);
  const step = await lastStep();
  assert.equal(step.passed, said);
  assert.equal(step.task, t.id);
  assert.match(results.at(-1) ?? "", /exactly as written/);
});

test("asking how it goes answers nothing: the question stays open", async () => {
  const t = await asking();
  await fromHome(t.id, "how long will it take?");
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, true);
  assert.equal(t.pending().length, 1);
});

test("the task says what it waits for: the question, or the words of a hold", async () => {
  const t = await asking();
  const asked = (await env.client.call("tasks.get", { task: t.id })).waiting;
  assert.deepEqual(
    asked.map(({ kind, text }) => ({ kind, text })),
    [{ kind: "question", text: QUESTION }],
  );
  const held = await env.client.call("tasks.create", { title: "Pick a date" });
  await env.client.call("tasks.update", { task: held.id, awaits_owner: true, why: "Which day is the fair?" });
  assert.equal((await env.client.call("tasks.get", { task: held.id })).waiting[0]?.text, "Which day is the fair?");
  await env.client.call("tasks.update", { task: held.id, awaits_owner: false });
  assert.deepEqual((await env.client.call("tasks.get", { task: held.id })).waiting, []);
});

test("a hold with no card: its agent goes on with the owner's words as theirs", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Book the fair",
    description: "Book it",
    assignee: "vera",
  });
  const chat = env.core.store.threads.byTask(task.id)[0]?.id ?? "";
  await env.settle(chat);
  await env.client.call("tasks.update", { task: task.id, awaits_owner: true, why: "Which day is the fair?" });
  await fromHome(task.id, "Friday, not Thursday", { awaits_owner: false });
  await env.settle(chat);
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, false);
  const told = env.core.store.messages
    .list(chat, 20)
    .filter((m) => m.author.kind === "user")
    .at(-1);
  assert.deepEqual(told?.parts, [{ type: "text", text: "Friday, not Thursday" }]);
});

test("a stopped task keeps the answer and does not start", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Paint the stand",
    description: "Paint",
    assignee: "vera",
  });
  const chat = env.core.store.threads.byTask(task.id)[0]?.id ?? "";
  await env.settle(chat);
  await env.client.call("tasks.update", { task: task.id, awaits_owner: true, why: "Which colour is the stand?" });
  await env.client.call("tasks.pause", { task: task.id, paused: true });
  const before = env.core.store.runs.list(chat, 20).length;
  await fromHome(task.id, "blue", { awaits_owner: false });
  assert.ok(env.core.store.tasks.get(task.id)?.paused_at);
  assert.equal(env.core.store.runs.list(chat, 20).length, before);
  assert.match(await words(task.id), /blue/);
  assert.equal((await lastStep()).passed, undefined);
});

test("an approval is never answered from another chat", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Approval test",
    description: "Clean the folder.",
    assignee: "superagent",
  });
  const pending = () => env.core.store.threads.byTask(task.id).flatMap((t) => env.core.store.inputs.pending(t.id));
  await waitFor(() => pending().length > 0, "the approval");
  assert.equal(pending()[0]?.kind, "confirm");
  await fromHome(task.id, "yes, go ahead", { awaits_owner: false });
  assert.equal(pending().length, 1);
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, true);
  assert.match(results.at(-1) ?? "", /only the owner answers this/);
});

test("words written about something else, or from anywhere but that turn, answer no task", async () => {
  const t = await asking();
  await assert.rejects(
    env.client.call("tasks.answer", { task: t.id }),
    /only a message the owner wrote about this task/,
  );
  const other = await env.client.call("tasks.create", { title: "Another one" });
  args = { task: t.id, awaits_owner: false };
  await env.client.call("threads.send", { thread: HOME_THREAD_ID, text: "the red one", about_task: other.id });
  await env.settle(HOME_THREAD_ID);
  args = undefined;
  assert.equal(t.pending().length, 1);
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, true);
});

test("files sent with an answer are not lost: Home's agent is told to add them to the task", async () => {
  const t = await asking();
  const { media } = await env.client.call("media.upload", {
    name: "cover.md",
    mime: "text/markdown",
    data: Buffer.from("# Cover").toString("base64"),
  });
  args = { task: t.id, awaits_owner: false };
  results.length = 0;
  const about = { thread: HOME_THREAD_ID, about_task: t.id, attachments: [media.id] };
  await env.client.call("threads.send", { ...about, text: "this one" });
  await env.settle(HOME_THREAD_ID);
  args = undefined;
  assert.equal(t.pending().length, 0);
  assert.equal((await lastStep()).passed, "this one");
  assert.match(results.at(-1) ?? "", new RegExp(`files did not go.*${media.id}`));
});

test("with several questions open, one message answers none of them", async () => {
  const t = await asking();
  const { store } = env.core;
  const [first] = t.pending();
  assert.ok(first);
  const { run_id, thread_id, agent_id } = first;
  const ask = { run_id, thread_id, agent_id, call_id: "q2", kind: "question" as const, waitMs: 60_000 };
  bindTaskInput(store, store.inputs.create({ ...ask, prompt: "And which size?" }));
  assert.equal(t.pending().length, 2);
  await fromHome(t.id, "the workshop one", { awaits_owner: false });
  assert.equal(t.pending().length, 2);
  assert.equal((await lastStep()).passed, undefined);
  assert.match(results.at(-1) ?? "", /only the owner answers this[\s\S]*And which size\?/);
  assert.match(await words(t.id), /the workshop one/);
});

/** A task whose work stopped, left to the owner by APX itself and not by a question of its agent. */
async function stuck(note = "Vera tried again and stopped without finishing it.") {
  const task = await env.client.call("tasks.create", {
    title: "Read the visits",
    description: "Read them",
    assignee: "vera",
    status: "doing",
  });
  const chat = env.core.store.threads.byTask(task.id)[0]?.id ?? "";
  await env.settle(chat);
  env.core.store.tasks.change(task.id, { awaits_owner: true }, "system", note);
  return { id: task.id, chat };
}

test("writing about a task that only stopped takes its notice off, even when the agent just talks", async () => {
  const t = await stuck();
  await fromHome(t.id, "how can I help?");
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, false);
  assert.deepEqual((await env.client.call("tasks.get", { task: t.id })).waiting, []);
  // Whoever answers knows nobody is on it, and what the notice said.
  assert.match(read.at(-1) ?? "", /Nobody is working on it/);
  assert.match(read.at(-1) ?? "", /stopped without finishing it/);
});

test("a stopped task goes on with the owner's words once the agent hands them over", async () => {
  const t = await stuck();
  await fromHome(t.id, "use the browser", { awaits_owner: false });
  await env.settle(t.chat);
  const told = env.core.store.messages
    .list(t.chat, 20)
    .filter((m) => m.author.kind === "user")
    .at(-1);
  assert.deepEqual(told?.parts, [{ type: "text", text: "use the browser" }]);
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, false);
});

test("a notice that asks the owner something stays until they answer it", async () => {
  const t = await stuck("Vera stopped days ago. Close it?");
  await fromHome(t.id, "what was it about?");
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, true);
});

test("a hold its agent set stays when the owner only talks about it", async () => {
  const t = await stuck();
  env.core.store.tasks.change(t.id, { awaits_owner: false }, "owner");
  env.core.store.tasks.change(t.id, { awaits_owner: true }, "vera", "Sign in to the shop.");
  await fromHome(t.id, "which shop?");
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, true);
});
