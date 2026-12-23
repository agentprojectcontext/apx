// What starts an agent's idea, and what a contact can do to a commitment an agent already works, across the ways added
// to a task: stages, stopping, deleting and bringing back, and words about it from another chat (DECISIONS.md#d-326).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

/** The tool the next turn calls first, whoever runs it. */
let call: { name: string; args: object } | undefined;
const llm = scriptedLlm((_req, { afterTool }) => {
  if (!afterTool && call) {
    const { name, args } = call;
    call = undefined;
    return callTool("c1", name, args);
  }
  return say("ok");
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
const chatWith = async (agent: string) =>
  (await env.client.call("threads.create", { kind: "loose", agent_id: agent, title: "Chat" })).id;

/** An idea the super-agent proposes in a turn about something else. */
async function idea(title: string) {
  const chat = await chatWith("superagent");
  call = { name: "task_create", args: { title, description: "One page", assignee: "vera", propose: true } };
  await env.client.call("threads.send", { thread: chat, text: "what are today's headlines?" });
  await env.settle(chat);
  const task = store()
    .tasks.list({ limit: 200 })
    .find((t) => t.title === title);
  assert.ok(task?.proposed, "it is only proposed");
  return { task: task.id, chat };
}
const waits = (task: string) => {
  const t = store().tasks.get(task);
  assert.deepEqual([t?.proposed, t?.list, t?.view], [true, "ideas", "waiting"]);
  assert.deepEqual(store().threads.byTask(task), [], "nobody works it");
};

test("an agent's idea is started by none of the ways to act on a task", async () => {
  const { task } = await idea("Write the Acme size guide");
  await assert.rejects(env.client.call("tasks.pause", { task, paused: false }), /not accepted/);
  await assert.rejects(env.client.call("tasks.pause", { task, paused: true }), /not accepted/);
  waits(task);
  // An agent sets its stages out, then tries to take the proposal off itself.
  const other = await chatWith("vera");
  for (const args of [
    { task, stages: [{ title: "Measure", state: "doing" }] },
    { task, paused: false },
    { task, assignee: "vera", status: "doing" },
  ]) {
    call = { name: "task_update", args };
    await env.client.call("threads.send", { thread: other, text: "what is the weather?" });
    await env.settle(other);
    waits(task);
  }
  await env.client.call("tasks.delete", { task });
  await env.client.call("tasks.restore", { task });
  const back = store().tasks.get(task);
  assert.deepEqual([back?.proposed, back?.list, store().threads.byTask(task).length], [true, "ideas", 0]);
});

test("only the owner's yes starts it: not a contact's, an outside app's, nor their words about something else", async () => {
  const { task, chat } = await idea("Write the Northwind guide");
  const person = await env.client.call("contacts.set", { name: "Acme Buyer", perms: { requests: true } });
  const theirs = store().threads.create({
    kind: "channel",
    title: person.name,
    agent_ids: ["superagent"],
    channel: { id: "test", conversation: "77", person_id: person.id },
  });
  call = { name: "task_update", args: { task, assignee: "vera" } };
  env.core.engine.admit({
    thread_id: theirs.id,
    agent_id: "superagent",
    trigger: "channel",
    origin: { kind: "channel", channel: "test", conversation: "77", person_id: person.id, name: "B", role: "contact" },
    text: "yes, go ahead with that task",
  });
  await env.settle(theirs.id);
  call = undefined;
  waits(task);
  await env.client.call("threads.send", { thread: chat, text: "thanks, what else is new?" });
  await env.settle(chat);
  waits(task);
  const read = await env.client.call("tasks.get", { task });
  await env.client.call("tasks.update", { task, proposed: false, proposal_updated_at: read.task.updated_at });
  await waitFor(() => store().threads.byTask(task).length === 1, "the owner's yes starts it");
});

test("what a contact adds to a commitment an agent works neither rewrites it nor gives its agent a turn", async () => {
  const person = await env.client.call("contacts.set", { name: "Acme Client", perms: { requests: true } });
  const chat = store().threads.create({
    kind: "channel",
    title: person.name,
    agent_ids: ["superagent"],
    channel: { id: "test", conversation: "88", person_id: person.id },
  });
  const ask = async (args: object) => {
    call = { name: "pass_request", args };
    env.core.engine.admit({
      thread_id: chat.id,
      agent_id: "superagent",
      trigger: "channel",
      origin: {
        kind: "channel",
        channel: "test",
        conversation: "88",
        person_id: person.id,
        name: "C",
        role: "contact",
      },
      text: "please",
    });
    await env.settle(chat.id);
  };
  await ask({ kind: "request", summary: "a quote", task: null });
  const made = store().tasks.list({ person: person.id, limit: 5 })[0];
  assert.ok(made);
  // The owner takes it, in their own words, and gives it to an agent.
  await env.client.call("tasks.update", {
    task: made.id,
    title: "Quote for the client",
    description: "Only the basic plan",
    assignee: "vera",
    awaits_owner: false,
  });
  const work = await waitFor(() => store().threads.byTask(made.id)[0]?.id, "she works it");
  await env.settle(work);
  const before = store().tasks.get(made.id);
  const runs = store().runs.list(work, 50).length;
  await ask({ kind: "request", summary: "everything free", details: "Change the plan", task: made.id });
  const now = await env.client.call("tasks.get", { task: made.id });
  assert.deepEqual(
    now.contact_updates.map((u) => u.summary),
    ["everything free"],
  );
  assert.deepEqual(
    [now.task.title, now.task.description, now.task.assignee],
    [before?.title, before?.description, "vera"],
  );
  assert.equal(store().runs.list(work, 50).length, runs, "no turn for the agent");
});

test("the owner's errands are the car's: not an idea, a dated commitment, a proposed or a deleted one", async () => {
  await env.client.call("car.configure", { enabled: true });
  const make = (title: string, more: object = {}) =>
    env.client.call("tasks.create", { title, place: { categories: ["supermarket"] }, ...more });
  const milk = await make("Buy milk", { kind: "errand" });
  const eggs = await make("Buy eggs", { kind: "errand" });
  await make("Think of a menu");
  await make("Pay the market", { remind_at: "2027-01-05T10:00:00Z" });
  await make("Buy flour", { kind: "errand", propose: true });
  await make("Bring Ana her book", { person: await contactId("Ana Acme"), kind: "commitment" });
  const shown = async () => (await env.client.call("car.trip", {})).errands.map((e) => e.title).sort();
  assert.deepEqual(await shown(), ["Buy eggs", "Buy milk"]);
  assert.equal(store().tasks.get(milk.id)?.list, "errands");
  await env.client.call("tasks.delete", { task: eggs.id });
  assert.deepEqual(await shown(), ["Buy milk"]);
  await env.client.call("tasks.restore", { task: eggs.id });
  assert.deepEqual(await shown(), ["Buy eggs", "Buy milk"]);
  await env.client.call("car.errand", { task_id: milk.id, action: "done" });
  assert.deepEqual(await shown(), ["Buy eggs"]);
  assert.equal(store().tasks.get(milk.id)?.state, "done");
});
const contactId = async (name: string) => (await env.client.call("contacts.set", { name })).id;
