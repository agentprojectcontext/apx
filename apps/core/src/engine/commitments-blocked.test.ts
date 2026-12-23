// What is open with someone the owner blocked (DECISIONS.md#d-323): it neither waits for the owner nor reminds them,
// stays as it was, and asks again once they are let in.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { taskGroupOf } from "@apx/protocol/task-groups";
import { watchSignals } from "../domain/signals.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

let clock = new Date(2026, 9, 1, 12, 0);
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")), clock: () => clock });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const unread = async (ref: string) =>
  (await env.client.call("notifications.list", { unread_only: true })).notifications
    .filter((n) => n.ref === ref)
    .map((n) => n.kind)
    .sort();
const waits = async (id: string) =>
  (await env.client.call("tasks.list", { limit: 200 })).tasks.find((t) => t.id === id)?.awaits_owner;
const told = (id: string) =>
  watchSignals(env.core.store, { now: new Date(clock.getTime() + 5 * 24 * 3600_000) })
    .map((s) => s.key)
    .filter((k) => k.endsWith(id));

test("open work with a blocked person stops asking for the owner, and asks again once they are let in", async () => {
  const { client, core } = env;
  const mallory = await client.call("contacts.set", { name: "Mallory", role: "contact" });
  const ana = await client.call("contacts.set", { name: "Ana", role: "contact" });
  const open = async (title: string, person: string, due_at: string) => {
    const t = await client.call("tasks.create", { title, person, due_at });
    await client.call("tasks.update", { task: t.id, awaits_owner: true });
    return t.id;
  };
  const late = await open("Call Mallory back", mallory.id, "2026-10-02");
  const later = await open("Send Mallory the quote", mallory.id, "2026-10-04");
  const others = await open("Send Ana the invoice", ana.id, "2026-10-04");
  clock = new Date(2026, 9, 2, 10, 0);
  core.scheduler.tick();
  assert.deepEqual(await unread(late), ["due", "task"]);
  assert.ok(told(late).length);
  const before = core.store.tasks.get(late);

  await client.call("contacts.set", { id: mallory.id, name: "Mallory", role: "blocked" });
  assert.deepEqual(await unread(late), [], "its notices leave the tray");
  assert.deepEqual(await unread(later), []);
  assert.equal(await waits(late), false);
  const seen = (await client.call("tasks.get", { task: late })).task;
  assert.equal(seen.awaits_owner, false);
  assert.notEqual(seen.view, "waiting", "nor is it shown among what waits for the owner");
  assert.deepEqual(told(late), [], "nor does a watch tell it");
  assert.deepEqual(core.store.tasks.get(late), before, "the task itself is untouched");
  clock = new Date(2026, 9, 4, 10, 0);
  core.scheduler.tick();
  assert.deepEqual(await unread(later), [], "a date that comes meanwhile is not told");
  assert.equal((await client.call("tasks.update", { task: later, title: "Quote" })).awaits_owner, false);
  for (const paused of [true, false]) {
    const { task } = await client.call("tasks.pause", { task: later, paused });
    assert.equal(task.awaits_owner, false, "stopping it and going on with it say the same");
  }
  assert.deepEqual(await unread(others), ["due", "task"], "anybody else's work goes on asking");
  assert.equal(await waits(others), true);

  await client.call("contacts.set", { id: mallory.id, name: "Mallory", role: "contact" });
  assert.equal(await waits(late), true);
  assert.equal(await waits(later), true);
  assert.deepEqual(await unread(late), ["task"], "it waits for the owner again");
  core.scheduler.tick();
  assert.deepEqual(await unread(late), ["due", "task"]);
  assert.deepEqual(await unread(later), ["due", "task"]);
  assert.ok(told(late).length);
});

test("closed while its person was blocked, it does not come back", async () => {
  const { client, core } = env;
  const eve = await client.call("contacts.set", { name: "Eve", role: "contact" });
  const t = await client.call("tasks.create", { title: "Answer Eve", person: eve.id, due_at: "2026-10-04" });
  await client.call("tasks.update", { task: t.id, awaits_owner: true });
  await client.call("contacts.set", { id: eve.id, name: "Eve", role: "blocked" });
  await client.call("tasks.close", { task: t.id, state: "dropped" });
  await client.call("contacts.set", { id: eve.id, name: "Eve", role: "contact" });
  core.scheduler.tick();
  assert.deepEqual(await unread(t.id), []);
});

test("nor does one left for the owner's review, or an agent's proposal, wait for them meanwhile", async () => {
  const { client, core } = env;
  const eve = await client.call("contacts.set", { name: "Eve", role: "contact" });
  const review = await client.call("tasks.create", { title: "Answer to Eve", person: eve.id });
  await client.call("tasks.update", { task: review.id, status: "review" });
  const task = { title: "Visit Eve", person: eve.id, assignee: "vera", description: "Ask her", propose: true };
  const idea = await client.call("tasks.create", task);
  const by = core.store.tasks.get(idea.id)?.proposed_by ?? assert.fail("nobody proposed it");
  const listed = async (id: string) => (await client.call("tasks.list", { limit: 200 })).tasks.find((t) => t.id === id);
  const group = async (id: string) => taskGroupOf((await listed(id)) ?? assert.fail(id), new Set());
  const notices = async () => [...(await unread(`review:${review.id}`)), ...(await unread(`proposal-author:${by}`))];
  assert.deepEqual([(await listed(review.id))?.view, (await listed(idea.id))?.view], ["waiting", "waiting"]);
  assert.equal(await group(review.id), "blocked");
  assert.deepEqual(await notices(), ["task", "task"]);

  await client.call("contacts.set", { id: eve.id, name: "Eve", role: "blocked" });
  assert.deepEqual([(await listed(review.id))?.view, (await listed(idea.id))?.view], ["working", "queued"]);
  assert.equal(await group(review.id), "review", "the panel counts it no more among what waits for the owner");
  assert.deepEqual(await notices(), []);
  await client.call("tasks.update", { task: review.id, status: "doing" });
  await client.call("tasks.update", { task: review.id, status: "review" });
  assert.deepEqual(await notices(), [], "put in review again meanwhile, it is not told");

  await client.call("contacts.set", { id: eve.id, name: "Eve", role: "contact" });
  assert.deepEqual([(await listed(review.id))?.view, (await listed(idea.id))?.view], ["waiting", "waiting"]);
  assert.equal(await group(review.id), "blocked");
  assert.deepEqual(await notices(), ["task", "task"]);
});
