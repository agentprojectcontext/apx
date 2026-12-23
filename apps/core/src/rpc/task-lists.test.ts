// Task.list and Task.view: the owner's four lists and where a task stands, read from what each entry already keeps
// (DECISIONS.md#d-323).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const add = (title: string, more: object = {}) => env.client.call("tasks.create", { title, ...more });
const LATER = "2099-01-05T12:00:00.000Z";

test("what the owner keeps goes to its own list: tasks, ideas, errands and commitments", async () => {
  const person = env.core.store.persons.create({ name: "Northwind", role: "contact" });
  const task = await add("Renew the Acme catalog", { description: "Photos", assignee: "vera", start_at: LATER });
  const idea = await add("A podcast about catalogs");
  const errand = await add("Buy batteries", { kind: "errand" });
  const reminder = await add("Call the plumber", { due_at: LATER });
  const promise = await add("Send the price list", { kind: "commitment", person: person.id, owed_by: "owner" });
  const all = (await env.client.call("tasks.list", {})).tasks;
  const listOf = (id: string) => all.find((t) => t.id === id)?.list;
  assert.deepEqual(
    [task, idea, errand, reminder, promise].map((t) => listOf(t.id)),
    ["tasks", "ideas", "errands", "commitments", "commitments"],
  );
  // The car reads errands by their kind, which the lists never change.
  assert.deepEqual([errand.kind, reminder.kind], ["errand", "task"]);
});

test("what an agent proposes is an idea whatever its kind, until the owner says yes", async () => {
  const store = env.core.store;
  const seen = await add("Compare the new prices", {
    description: "At two shops",
    kind: "errand",
    assignee: "vera",
    start_at: LATER,
  });
  store.tasks.change(seen.id, { proposed: true }, "superagent");
  assert.deepEqual([store.tasks.get(seen.id)?.list, store.tasks.get(seen.id)?.view], ["ideas", "waiting"]);
  await env.client.call("tasks.update", {
    task: seen.id,
    proposed: false,
    proposal_updated_at: store.tasks.get(seen.id)?.updated_at ?? "",
  });
  assert.equal(store.tasks.get(seen.id)?.list, "errands");
});

test("an idea given to an agent becomes a task, and a worked one stays a task with no agent", async () => {
  const idea = await add("Write the size guide", { description: "One page" });
  assert.equal(idea.list, "ideas");
  const given = await env.client.call("tasks.update", { task: idea.id, assignee: "vera", start_at: LATER });
  assert.deepEqual([given.list, given.view], ["tasks", "scheduled"]);
  env.core.store.tasks.change(
    idea.id,
    { plan: "- [x] Draft", summary: "Half way", assignee: null, start_at: null },
    "vera",
  );
  assert.equal(env.core.store.tasks.get(idea.id)?.list, "ideas", "what is only written about it is no work");
  env.core.store.tasks.change(idea.id, { status: "doing" }, "owner");
  assert.equal(env.core.store.tasks.get(idea.id)?.list, "tasks");
});

test("a task says whether it waits for the owner, works, waits its turn, is stopped or closed", async () => {
  const store = env.core.store;
  const t = await add("Sort the orders", { description: "By date", assignee: "vera", start_at: LATER });
  const view = () => store.tasks.get(t.id)?.view;
  store.tasks.change(t.id, { start_at: null }, "owner");
  assert.equal(view(), "queued");
  store.tasks.change(t.id, { status: "doing" }, "vera");
  assert.equal(view(), "working");
  store.tasks.change(t.id, { awaits_owner: true }, "vera");
  assert.equal(view(), "waiting");
  await env.client.call("tasks.pause", { task: t.id, paused: true });
  assert.equal(view(), "paused");
  store.tasks.change(t.id, { state: "dropped" }, "owner");
  assert.equal(view(), "closed");
});
