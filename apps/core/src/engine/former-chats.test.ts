// The chats of the agents that became hats: kept to read, and gone on with in a new one (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { asCall, hatsProject } from "./hats.test-support.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
let prices: string;
let group: string;
let own: string;
before(async () => {
  h = await hatsProject();
  prices = await h.chat(h.project, h.writer);
  await h.send(prices, "The buy button is covered on phones");
  own = await h.chat(h.project, h.lead);
  await h.send(own, "Hello");
  h.store.threads.join(own, h.writer);
  group = h.store.threads.create({
    kind: "group",
    title: "Launch",
    agent_ids: [h.writer, h.reviewer],
    project_id: h.project,
  }).id;
  h.store.threads.mergeContext(group, { group: {} } as never);
  await h.apply();
});
after(() => h.close());

const last = () => JSON.stringify(h.llm.calls.at(-1)?.messages.at(-1)?.content);

test("the owner's chat with an agent that left stays as it was, only to read", async () => {
  const { thread, messages } = await h.call("threads.get", { thread: prices });
  assert.deepEqual([thread.agent_ids, thread.former, thread.owner_writes], [[h.writer], true, false]);
  assert.ok(messages.length >= 2);
  await assert.rejects(h.call("threads.send", { thread: prices, text: "Fix it" }), /kept to read/);
  assert.equal(h.store.threads.get(own)?.former, undefined, "a chat of the agent that stays goes on");
  await h.send(own, "Still there?");
  assert.equal(h.store.runs.list(own, 1)[0]?.agent_id, h.lead);
});

test("it goes on in a new chat with the one agent, its hat on, told once what was said", async () => {
  const made = await h.call("sessions.promote", { thread: prices });
  assert.deepEqual(
    [made.agent_ids, made.hat, made.follows, made.owner_writes, made.project_id],
    [[h.lead], h.writer, prices, true, h.project],
  );
  assert.equal(h.store.runs.list(made.id).length, 0, "opening it runs no turn");
  const old = h.store.threads.get(prices);
  assert.deepEqual([old?.moved_to, old?.archived, old?.agent_ids], [made.id, true, [h.writer]]);
  assert.equal((await h.call("sessions.promote", { thread: prices })).id, made.id, "asked twice, it is the same one");

  await h.send(made.id, "Go on");
  assert.match(last(), /goes on from an earlier one/);
  assert.match(last(), /Owner: The buy button is covered on phones/);
  assert.match(last(), new RegExp(`read_chat ${prices}`));
  const said = h.store.messages.list(made.id, 50);
  assert.ok(!JSON.stringify(said).includes("buy button"), "the brief is never the owner's words here");
  await h.send(made.id, "And then?");
  assert.doesNotMatch(last(), /goes on from an earlier one/);
  await h.send(made.id, asCall("read_chat", { chat: prices }));
  assert.match(JSON.stringify(h.llm.calls.at(-1)?.messages), /covered on phones/);
});

test("a chat several of them were in goes on with no hat", async () => {
  const made = await h.call("sessions.promote", { thread: group });
  assert.deepEqual([made.agent_ids, made.hat, made.follows], [[h.lead], undefined, group]);
});

test("only the owner goes on with one", async () => {
  const seen = { id: h.lead, run_id: "r", thread_id: own };
  await assert.rejects(h.callAs("sessions.promote", { thread: group }, { actor: "agent", agent: seen } as never));
});

test("undone, each is its agent's again and what was said since stays", async () => {
  const made = h.store.threads.get(prices)?.moved_to ?? assert.fail("it did not go on");
  await h.call("projects.hats_restore", { project: h.project });
  const old = h.store.threads.get(prices);
  assert.deepEqual(
    [old?.moved_to, old?.former, old?.owner_writes, old?.archived],
    [undefined, undefined, true, undefined],
  );
  await h.send(prices, "Are you back?");
  assert.equal(h.store.runs.list(prices, 1)[0]?.agent_id, h.writer);
  assert.ok(h.store.messages.list(made, 50).length >= 4);
  await h.send(made, "And you?");
  assert.equal(h.store.runs.list(made, 1)[0]?.agent_id, h.lead);
});
