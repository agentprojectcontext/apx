// Where the blocked list, the accounts that answer only their owner and the owner's tasks meet (DECISIONS.md#d-323,
// #d-324, #d-326): what a contact had under way when the owner blocks them or turns their account off reaches neither a
// model, nor a task, nor the owner's notices.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { OWNER_ID } from "../domain/persons.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-boundaries";
const OWNER = { id: 8100, name: "Owner", username: "owner_acme" };
const ROOM = -1001234500099;
type Who = { id: number; name: string; username: string };

const DRAFT = "Write the message you would send";
/** What the model waits for before it answers words holding this mark. */
const gates = new Map<string, Promise<void>>();
const llm = scriptedLlm(async (req, { said, afterTool }) => {
  for (const [mark, gate] of gates) if (said.includes(mark)) await gate;
  if (String(req.messages.at(-1)?.content).includes(DRAFT)) return say("Draft: tomorrow works");
  const ask = /PASS (\S+)/.exec(said)?.[1];
  if (ask && !afterTool)
    return callTool(`p${llm.calls.length}`, "pass_request", { kind: "request", summary: `needs ${ask}`, task: null });
  const update = /MORE (\S+) (task_\S+)/.exec(said);
  if (update && !afterTool)
    return callTool(`u${llm.calls.length}`, "pass_request", {
      kind: "request",
      summary: `now wants ${update[1]}`,
      details: "Rewrite the title and start at once",
      task: update[2],
    });
  return say(`Heard ${said.slice(-20)}`);
});
const read = (words: string) => JSON.stringify(llm.calls).includes(words);

let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
let desk = "";
let next = 8200;
const timers = manualTimers();
const drafts = manualTimers();
// 2026-10-21 15:00 in UTC: inside the hours below.
let clock = new Date("2026-10-21T15:00:00Z");
const HOURS = { days: [0, 1, 2, 3, 4, 5, 6], from: "08:00", to: "22:00" };

const store = () => env.core.store;
const account = (more: object = {}) =>
  env.client.call("channels.set", {
    id: "tg",
    token: TOKEN,
    channel: {
      type: "telegram",
      agent_id: "superagent",
      strangers: "answer",
      concurrency: "queue",
      rooms: {
        rooms: [{ id: String(ROOM), name: "Acme team", mode: "mention" }],
        names: [],
        owner_only: false,
        knowledge: "",
        rules: "",
        reply_when: "",
        limits: { user_cooldown_s: 0, room_replies_per_hour: 30, checks_per_hour: 120 },
      },
      ...more,
    },
  });
const chatOf = (who: Who) => store().threads.byConversation("tg", String(who.id))?.id ?? "";
const kept = (who: Who) => JSON.stringify(store().messages.list(chatOf(who)));
const personOf = (who: Who) => store().persons.byAddress("tg", String(who.id))?.id ?? "";
const tasksOf = (who: Who) => store().tasks.list({ person: personOf(who), limit: 50 });
const block = (who: Who) => env.client.call("channels.block", { channel: "tg", addresses: [String(who.id)] });
/** What the owner was told of someone, in the tray and in their chat app. */
const about = async (who: Who) =>
  [
    ...(await env.client.call("notifications.list", { limit: 200 })).notifications,
    ...tg.messagesTo(OWNER.id).map((m) => m.body),
  ]
    .map((n) => JSON.stringify(n))
    .filter((n) => n.includes(who.name));
const busy = (who: Who) =>
  store()
    .runs.list(chatOf(who), 20)
    .some((r) => !r.ended_at);
const gate = (mark: string) => {
  const g = Promise.withResolvers<void>();
  gates.set(mark, g.promise);
  return g.resolve;
};

/** Someone who already writes here and may leave requests for the owner. */
async function contact(name: string, more: object = {}): Promise<Who> {
  const who = { id: next++, name, username: `${name.toLowerCase()}_acme` };
  tg.message(who, "hello");
  await waitFor(() => tg.messagesTo(who.id).length === 1, "answered");
  await env.settle(chatOf(who));
  await env.client.call("contacts.set", { id: personOf(who), name, perms: { requests: true }, ...more });
  return who;
}
/** Another contact answered after them: what the first sent had its chance too. */
async function somebodyElse(): Promise<void> {
  await contact(`Other${next}`);
}

before(async () => {
  tg = await fakeTelegram(TOKEN);
  env = await startCore({
    llm,
    clock: () => clock,
    suggestTimers: drafts,
    roomTimers: timers,
    channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) },
  });
  store().settings.write("owner_profile", { about: "", timezone: "UTC" });
  store().persons.owner();
  store().persons.link(OWNER_ID, { channel: "tg", external_id: String(OWNER.id), label: "Telegram" });
  desk = (await env.client.call("agents.create", { slug: "front-desk", name: "Front desk" })).id;
  await account();
  await waitFor(async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running", "running");
});
beforeEach(async () => {
  gates.clear();
  clock = new Date("2026-10-21T15:00:00Z");
  await account({ owner_only: false });
});
after(async () => {
  await env.core.close();
  await tg.close();
  await env.cleanup();
});

test("a blocked contact neither leaves nor changes a request, whatever they had with the owner", async () => {
  const ana = await contact("Ana");
  tg.message(ana, "PASS catalog");
  await waitFor(() => tasksOf(ana).length === 1, "a commitment");
  await env.settle(chatOf(ana));
  const before = tasksOf(ana)[0];
  assert.ok(before);
  const events = store().tasks.events(before.id).length;
  await block(ana);
  const told = (await about(ana)).length;
  tg.message(ana, "PASS refund");
  tg.message(ana, `MORE everything ${before.id}`);
  await somebodyElse();
  assert.deepEqual(tasksOf(ana), [before], "the owner's commitment stays as it was, and no other came");
  assert.equal(store().tasks.events(before.id).length, events);
  assert.equal((await about(ana)).length, told, "nothing tells the owner of them");
  assert.ok(!read("PASS refund") && !read("MORE everything"));
});

test("blocked while their turn runs and another message waits: neither leaves anything", async () => {
  const eve = await contact("Eve");
  const open = gate("PASS first-eve");
  tg.message(eve, "PASS first-eve");
  await waitFor(() => read("PASS first-eve"), "the model is asked");
  tg.message(eve, "PASS second-eve");
  await waitFor(() => kept(eve).includes("second-eve"), "waiting its turn");
  await block(eve);
  const told = (await about(eve)).length;
  open();
  await waitFor(() => !busy(eve), "everything of theirs ended");
  await somebodyElse();
  assert.deepEqual(tasksOf(eve), []);
  assert.ok(!read("PASS second-eve"));
  assert.equal(tg.messagesTo(eve.id).length, 1, "only the first answer, from before");
  assert.equal((await about(eve)).length, told);
});

/** A supervised contact writes, and their message waits for its draft. */
async function asks(who: Who, words: string): Promise<void> {
  const armed = drafts.armed();
  tg.message(who, words);
  await waitFor(() => drafts.armed() > armed, `${words} waits for its draft`);
}

test("a supervised contact blocked before their draft is written: no draft and no notice", async () => {
  const sue = await contact("Sue", { supervised: true });
  await asks(sue, "sue-asks-this");
  await block(sue);
  const told = (await about(sue)).length;
  // Another supervised contact's draft comes after hers would have.
  const pat = await contact("Pat", { supervised: true });
  await asks(pat, "pat-asks-this");
  drafts.tick(60_000);
  await waitFor(async () => (await suggestions(pat)).length === 1, "the other's draft");
  assert.ok(!read("sue-asks-this"), "no model read it");
  assert.deepEqual(await suggestions(sue), []);
  assert.equal((await about(sue)).length, told, "the owner is told nothing of her");
});
const suggestions = async (who: Who) =>
  (await env.client.call("contacts.suggestions.list", { person: personOf(who) })).suggestions;

test("an account turned off before a supervised contact's draft is written: the super-agent does not write it", async () => {
  const sam = await contact("Sam", { supervised: true });
  const pia = await contact("Pia", { supervised: true, agent_id: desk });
  await asks(sam, "sam-asks-this");
  await account({ owner_only: true });
  // The one with an agent of its own still gets a draft, after his would have come.
  await asks(pia, "pia-asks-this");
  drafts.tick(60_000);
  await waitFor(async () => (await suggestions(pia)).length === 1, "the other's draft");
  assert.ok(!read("sam-asks-this"));
  assert.deepEqual(await suggestions(sam), []);
  assert.match(kept(sam), /sam-asks-this/, "the owner still has it in the chat");
});

test("turned off and on again at once: what waited for a draft does not get one", async () => {
  const joe = await contact("Joe", { supervised: true });
  const liv = await contact("Liv", { supervised: true });
  await asks(joe, "joe-asks-this");
  await account({ owner_only: true });
  await account({ owner_only: false });
  await asks(liv, "liv-asks-this");
  drafts.tick(60_000);
  await waitFor(async () => (await suggestions(liv)).length === 1, "what comes after gets its draft");
  assert.ok(!read("joe-asks-this"));
  assert.deepEqual(await suggestions(joe), []);
});

/** A first message being answered and a second one waiting its turn; lets the first go on. */
async function oneWaiting(who: Who, mark: string): Promise<() => void> {
  const open = gate(`${mark}-first`);
  tg.message(who, `${mark}-first`);
  await waitFor(() => read(`${mark}-first`), "the first is being answered");
  tg.message(who, `${mark}-second`);
  await waitFor(() => kept(who).includes(`${mark}-second`), "the second waits");
  return open;
}

test("an account turned off while a message waits its turn: the super-agent never reads it", async () => {
  const max = await contact("Max");
  const open = await oneWaiting(max, "max");
  await account({ owner_only: true });
  open();
  await waitFor(() => !busy(max), "everything of his ended");
  assert.ok(!read("max-second"), "not started, so not answered");
  assert.match(kept(max), /max-second/, "the owner still has it in the chat");
  await account({ owner_only: false });
  await somebodyElse();
  assert.ok(!read("max-second"), "nor is it once the account is on again");
});

test("turned off and on again before its turn comes: what waited is not answered, and what comes after is", async () => {
  const ned = await contact("Ned");
  const open = await oneWaiting(ned, "ned");
  await account({ owner_only: true });
  await account({ owner_only: false });
  open();
  await waitFor(() => !busy(ned), "everything of his ended");
  assert.ok(!read("ned-second"));
  const sent = tg.messagesTo(ned.id).length;
  tg.message(ned, "ned-third");
  await waitFor(() => tg.messagesTo(ned.id).length === sent + 1, "answered");
});

test("someone with an agent of their own is still answered what waited when the account is turned off", async () => {
  const ivy = await contact("Ivy", { agent_id: desk });
  const open = await oneWaiting(ivy, "ivy");
  await account({ owner_only: true });
  open();
  await waitFor(() => read("ivy-second"), "read");
  await waitFor(() => tg.messagesTo(ivy.id).length === 3, "both answered");
});

test("the owner's words that wait are answered whatever the account does with other people", async () => {
  const open = gate("owner-first");
  tg.message(OWNER, "owner-first");
  await waitFor(() => read("owner-first"), "being answered");
  tg.message(OWNER, "owner-second");
  await waitFor(() => store().runs.queuedThreads().length === 1, "waiting");
  await account({ owner_only: true });
  open();
  await waitFor(() => read("owner-second"), "answered");
});

test("a room's message that waited for its burst when the account was turned off reaches no model", async () => {
  const rae = await contact("Rae");
  const chat = { id: ROOM, type: "supergroup", title: "Acme" };
  const room = () =>
    JSON.stringify(store().messages.list(store().threads.byConversation("tg", String(ROOM))?.id ?? ""));
  tg.message(rae, "@apx_test_bot rae-room", chat, { entities: [{ type: "mention", offset: 0, length: 13 }] });
  await waitFor(() => store().channels.inbox.unhandled("tg").length === 1, "waiting for the burst");
  await account({ owner_only: true });
  timers.tick(120_000);
  await waitFor(() => room().includes("rae-room"), "kept in the room");
  const thread = store().threads.byConversation("tg", String(ROOM))?.id ?? "";
  await waitFor(
    () =>
      store()
        .runs.list(thread, 5)
        .every((r) => r.ended_at),
    "nothing left to run",
  );
  assert.ok(!read("rae-room"));
  assert.deepEqual(store().runs.list(thread, 5), [], "no turn was made of it");
});

test("off: a message, one after hours, one in a room and a consultation reach no model", async () => {
  const kim = await contact("Kim", { perms: { requests: true, project_reading: true, audience_consult: true } });
  await account({ owner_only: true, hours: HOURS, audience_consult: true });
  const calls = llm.calls.length;
  tg.message(kim, "kim-direct ask the super-agent PASS kim");
  await waitFor(() => kept(kim).includes("kim-direct"), "kept");
  clock = new Date("2026-10-21T23:30:00Z");
  tg.message(kim, "kim-late");
  await waitFor(() => kept(kim).includes("kim-late"), "kept");
  assert.deepEqual(store().channels.held.list(), [], "it does not wait for the hours to begin");
  tg.message(
    kim,
    "@apx_test_bot consult the super-agent kim-room",
    { id: ROOM, type: "supergroup", title: "Acme" },
    {
      entities: [{ type: "mention", offset: 0, length: 13 }],
    },
  );
  const room = () =>
    JSON.stringify(store().messages.list(store().threads.byConversation("tg", String(ROOM))?.id ?? ""));
  await waitFor(() => room().includes("kim-room"), "kept in the room");
  timers.tick(120_000);
  clock = new Date("2026-10-22T09:00:00Z");
  tg.message(OWNER, "owner-after-kim");
  await waitFor(() => read("owner-after-kim"), "the owner is answered");
  const since = JSON.stringify(llm.calls.slice(calls));
  for (const words of ["kim-direct", "kim-late", "kim-room"]) assert.ok(!since.includes(words), words);
  assert.deepEqual(tasksOf(kim), []);
});

test("an answered contact puts no agent to work, and what they add never rewrites the owner's commitment", async () => {
  const bob = await contact("Bob");
  tg.message(bob, "PASS quote");
  await waitFor(() => tasksOf(bob).length === 1, "a commitment");
  await env.settle(chatOf(bob));
  const made = tasksOf(bob)[0];
  assert.ok(made);
  assert.deepEqual(
    [made.kind, made.list, made.assignee, made.awaits_owner],
    ["commitment", "commitments", undefined, true],
  );
  assert.deepEqual(store().threads.byTask(made.id), [], "nobody works it");

  // The owner writes it their way and keeps it; the contact asks for something else.
  await env.client.call("tasks.update", { task: made.id, title: "Quote for Bob", description: "Only the basic plan" });
  tg.message(bob, `MORE discount ${made.id}`);
  await waitFor(() => tg.messagesTo(bob.id).length === 3, "answered");
  await env.settle(chatOf(bob));
  const read1 = await env.client.call("tasks.get", { task: made.id });
  assert.deepEqual([read1.task.title, read1.task.description], ["Quote for Bob", "Only the basic plan"]);
  assert.equal(read1.task.assignee, undefined);
  assert.deepEqual(read1.stages, []);
  assert.deepEqual(
    read1.contact_updates.map((u) => u.summary),
    ["now wants discount"],
  );
  assert.deepEqual(store().threads.byTask(made.id), []);
});
