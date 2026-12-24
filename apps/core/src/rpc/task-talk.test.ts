// The owner's chat about a task (threads.create about_task): each message is about it, on a model of its own.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ownerYes } from "../domain/owner-yes.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

const read: string[] = [];
const llm = scriptedLlm((req) => {
  read.push(req.messages.map((m) => String(m.content)).join("\n"));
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

const task = (title: string) => env.client.call("tasks.create", { title, description: "Renew the Acme catalog." });
const talk = (about_task: string) =>
  env.client.call("threads.create", { kind: "loose", agent_id: "superagent", about_task });

test("all the owner writes there is about the task, and stays on it", async () => {
  const { id } = await task("Acme catalog");
  const chat = await talk(id);
  assert.deepEqual([chat.about_task, chat.title, chat.owner_writes], [id, "Acme catalog", true]);
  for (const text of ["use the blue cover", "and print fifty"]) {
    await env.client.call("threads.send", { thread: chat.id, text });
    await env.settle(chat.id);
    assert.equal(env.core.store.runs.list(chat.id, 1)[0]?.input?.origin.kind, "user");
  }
  assert.match(read.at(-1) ?? "", /The owner's message is about task/);
  const { asked } = (await env.client.call("tasks.get", { task: id })).task;
  assert.deepEqual(
    asked?.map((a) => a.text),
    ["use the blue cover", "and print fifty"],
  );
  assert.equal(env.core.store.threads.get(chat.id)?.title, "Acme catalog", "it keeps the task's name");
});

test("its model is its own: Home keeps the one it had", async () => {
  const { id } = await task("Acme prices");
  const chat = await talk(id);
  await env.client.call("threads.model", { thread: chat.id, model_choice: { model: "fake/fake-2", router: false } });
  await env.client.call("threads.send", { thread: chat.id, text: "how is it going?" });
  await env.settle(chat.id);
  assert.equal(env.core.store.threads.get(chat.id)?.model_choice?.model, "fake/fake-2");
  assert.equal(env.core.store.threads.get(HOME_THREAD_ID)?.model_choice, undefined);
  assert.equal(env.core.store.runs.list(HOME_THREAD_ID, 5).length, 0, "nothing was written in Home");
});

test("one about a task that is not there is not made, and a deleted task leaves a plain chat", async () => {
  const before = env.core.store.threads.list().length;
  await assert.rejects(talk("task_missing"));
  assert.equal(env.core.store.threads.list().length, before);
  const { id } = await task("Acme stock");
  const chat = await talk(id);
  await env.client.call("tasks.delete", { task: id });
  await env.client.call("threads.send", { thread: chat.id, text: "never mind" });
  await env.settle(chat.id);
  const origin = env.core.store.runs.list(chat.id, 1)[0]?.input?.origin;
  assert.equal(origin?.kind === "user" && origin.about_task, undefined);
});

test("there is one per task, whoever asks for it, and the task says which", async () => {
  const { id } = await task("Acme booth");
  const chat = await talk(id);
  env.core.store.threads.arrange(chat.id, { archived: true });
  const again = await talk(id);
  assert.deepEqual([again.id, again.archived ?? false], [chat.id, false]);
  assert.equal(env.core.store.threads.list().filter((t) => t.about_task === id).length, 1);
  assert.equal((await env.client.call("tasks.get", { task: id })).talk?.id, chat.id);
});

test("a yes there accepts what was offered in it, except while the task itself waits for the owner", async () => {
  const { id } = await task("Acme fair");
  const chat = await talk(id);
  const { run } = await env.client.call("threads.send", { thread: chat.id, text: "yes" });
  assert.equal(ownerYes(env.core.store, run.id)?.thread_id, chat.id);
  env.core.store.tasks.change(id, { awaits_owner: true }, "system");
  assert.equal(ownerYes(env.core.store, run.id), undefined);
  await env.settle(chat.id);
});

test("an expired task the owner opens again goes on with its agent; any other reopening starts nothing", async () => {
  const { store } = env.core;
  for (const [outcome, goesOn] of [
    ["expired", true],
    [undefined, false],
  ] as const) {
    const made = await env.client.call("tasks.create", {
      title: "Acme stand",
      description: "Book the stand.",
      assignee: "superagent",
      start_at: "2099-01-01T00:00:00.000Z",
    });
    const chat = store.threads.create({
      kind: "loose",
      title: "Acme stand",
      agent_ids: ["superagent"],
      task_id: made.id,
    });
    store.tasks.change(made.id, { state: "dropped", start_at: null, ...(outcome ? { outcome } : {}) }, "system");
    await env.client.call("tasks.close", { task: made.id, state: "open" });
    // The turn is made in the same call, so with none there already there is nothing to wait for.
    assert.equal(store.runs.list(chat.id, 5).length > 0, goesOn, String(outcome));
    if (goesOn) await env.settle(chat.id);
  }
});
