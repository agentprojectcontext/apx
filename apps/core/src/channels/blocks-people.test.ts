// Blocking people who already wrote, on Telegram (DECISIONS.md#d-323): the chat goes to the archive and comes back,
// a waiting request closes, a room goes on without them, a restart changes nothing, and only the owner may do it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { OWNER_ID } from "../domain/persons.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, tempDir, waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-blocks-people";
const ROOM = -1001234500077;
const OWNER = { id: 7000, name: "Owner", username: "owner_acme" };
const MALLORY = { id: 7001, name: "Mallory", username: "mallory_x" };
const ANA = { id: 7002, name: "Ana", username: "ana_acme" };

/** Turns that say "slow-answer" wait here until they are let go. */
const slow = { go: () => {}, gate: Promise.resolve() };
const llm = scriptedLlm(async (_req, { said }) => {
  if (said.includes("slow-answer")) {
    await slow.gate;
    return say(`Heard: ${said.match(/from-\w+/g)?.at(-1)}`);
  }
  return say(`Heard: ${said.split("\n").at(-1)?.slice(-60)}`);
});
const read = (words: string) => JSON.stringify(llm.calls).includes(words);

let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
const home = tempDir("apx-blocks-");
const timers = manualTimers();

const boot = async () => {
  env = await startCore({
    home: home.path,
    llm,
    roomTimers: timers,
    channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) },
  });
};
const running = () =>
  waitFor(async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running", "running");
const list = async () => (await env.client.call("channels.blocks", { channel: "tg" })).blocks;
const block = async (...addresses: string[]) => env.client.call("channels.block", { channel: "tg", addresses });
const chatOf = (id: number) => env.core.store.threads.byConversation("tg", String(id));
const kept = (id: number) => JSON.stringify(env.core.store.messages.list(chatOf(id)?.id ?? ""));
const mention = (text: string) => ({
  entities: [{ type: "mention", offset: text.indexOf("@apx_test_bot"), length: "@apx_test_bot".length }],
});
const inRoom = (who: typeof ANA, text: string) =>
  tg.message(who, text, { id: ROOM, type: "supergroup", title: "Acme team" }, mention(text));

before(async () => {
  tg = await fakeTelegram(TOKEN);
  await boot();
  env.core.store.persons.owner();
  env.core.store.persons.link(OWNER_ID, { channel: "tg", external_id: String(OWNER.id), label: "Telegram" });
  await env.client.call("channels.set", {
    id: "tg",
    token: TOKEN,
    channel: {
      type: "telegram",
      agent_id: "superagent",
      strangers: "answer",
      rooms: {
        rooms: [{ id: String(ROOM), name: "Acme team", mode: "mention" }],
        names: [],
        owner_only: false,
        knowledge: "",
        rules: "",
        reply_when: "",
        limits: { user_cooldown_s: 0, room_replies_per_hour: 30, checks_per_hour: 120 },
      },
    },
  });
  await running();
});
after(async () => {
  await env.core.close();
  await tg.close();
  await env.cleanup();
  await home.remove();
});

test("someone who already wrote: blocked, their chat is archived whole; let in again, it comes back", async () => {
  tg.message(MALLORY, "first-words");
  await waitFor(() => tg.messagesTo(MALLORY.id).length === 1, "answered before the block");
  const person = env.core.store.persons.byAddress("tg", String(MALLORY.id));
  assert.ok(person);

  const task = await env.client.call("tasks.create", { title: "Call Mallory", person: person.id });
  await env.client.call("tasks.update", { task: task.id, awaits_owner: true });
  const waits = async () => (await env.client.call("tasks.get", { task: task.id })).task.awaits_owner;

  const { blocks } = await block("@Mallory_X");
  assert.equal(await waits(), false, "nor does what is open with them ask for the owner");
  assert.equal(blocks[0]?.name, "Mallory (@mallory_x)", "the list says who it is");
  assert.equal(chatOf(MALLORY.id)?.archived, true);
  assert.equal(env.core.store.persons.get(person.id)?.role, "blocked");

  // Another username does not get them through: their id was known.
  tg.message({ ...MALLORY, username: "somebody_else" }, "words-while-blocked");
  await waitFor(async () => (await list())[0]?.dropped === 1, "dropped");
  assert.ok((await list())[0]?.last_dropped_at);
  assert.ok(!kept(MALLORY.id).includes("words-while-blocked"));
  await assert.rejects(
    env.client.call("channels.send", { thread: chatOf(MALLORY.id)?.id ?? "", text: "hi" }),
    /block/i,
    "nothing goes out to them either",
  );

  assert.deepEqual(await env.client.call("channels.unblock", { id: blocks[0]?.id ?? "" }), { removed: true });
  assert.ok(!chatOf(MALLORY.id)?.archived);
  assert.match(kept(MALLORY.id), /first-words/, "nothing of it was lost");
  assert.equal(await waits(), true);
  tg.message(MALLORY, "words-after");
  await waitFor(() => read("words-after"), "answered again");
  assert.ok(!read("words-while-blocked"), "what came meanwhile never arrives late");
});

test("a chat the owner had archived themself stays archived after the block is lifted", async () => {
  const thread = chatOf(MALLORY.id)?.id ?? "";
  await env.settle(thread);
  env.core.store.threads.arrange(thread, { archived: true });
  const person = env.core.store.persons.byAddress("tg", String(MALLORY.id))?.id ?? "";
  assert.equal((await env.client.call("contacts.block", { person, blocked: true })).role, "blocked");
  assert.equal((await env.client.call("contacts.block", { person, blocked: false })).role, "contact");
  assert.equal(env.core.store.threads.get(thread)?.archived, true);
  assert.deepEqual(await list(), []);
});

test("in a room a blocked person is neither kept nor answered, and the others go on", async () => {
  await block(String(MALLORY.id));
  inRoom(MALLORY, "@apx_test_bot room-words-blocked");
  await waitFor(async () => ((await list())[0]?.dropped ?? 0) > 0, "dropped");
  inRoom(ANA, "@apx_test_bot room-words-ana");
  await waitFor(() => {
    // The room answers once the talk pauses.
    timers.tick(60_000);
    return read("room-words-ana");
  }, "Ana is answered");
  assert.ok(!read("room-words-blocked"));
  assert.ok(!kept(ROOM).includes("room-words-blocked"));
  assert.ok(!chatOf(ROOM)?.archived, "the room is everybody's");
});

test("someone in a room blocked while their answer is being written does not get it; anybody else does", async () => {
  const carol = { id: 7004, name: "Carol", username: "carol_room" };
  const heard = (words: string) => tg.messagesTo(ROOM).some((m) => JSON.stringify(m).includes(words));
  const asked = async (who: typeof ANA, words: string) => {
    slow.gate = new Promise((go) => {
      slow.go = go;
    });
    inRoom(who, `@apx_test_bot slow-answer ${words}`);
    await waitFor(() => {
      timers.tick(60_000);
      return read(words);
    }, `${words} is being answered`);
  };
  const ended = async () => {
    slow.go();
    await env.settle(chatOf(ROOM)?.id ?? "");
  };
  await asked(carol, "from-carol");
  const { blocks } = await block("@carol_room");
  await ended();
  await asked(ANA, "from-ana");
  await ended();
  await waitFor(() => heard("from-ana"), "Ana gets hers");
  assert.ok(!heard("from-carol"), "nothing is said to who was just blocked");
  await env.client.call("channels.unblock", { id: blocks[0]?.id ?? "" });
});

test("someone also under a blocked mail domain is let in everywhere or nowhere", async () => {
  await env.client.call("channels.set", {
    id: "mail",
    channel: {
      type: "email",
      agent_id: "superagent",
      enabled: false,
      email: {
        address: "owner@example.org",
        imap: { host: "mail.example.org", port: 993, tls: "implicit" },
        smtp: { host: "mail.example.org", port: 465, tls: "implicit" },
      },
    },
  });
  const erin = env.core.store.persons.create({ name: "Erin", role: "contact" }).id;
  for (const [channel, external_id] of [
    ["tg", "7005"],
    ["mail", "erin@acme.example"],
  ] as const)
    env.core.store.persons.link(erin, { channel, external_id });
  await block("7005");
  const { blocks } = await env.client.call("channels.block", { channel: "mail", addresses: ["@acme.example"] });
  await assert.rejects(env.client.call("contacts.block", { person: erin, blocked: false }), /everyone at @acme/);
  assert.ok(
    (await list()).some((b) => b.address === "7005"),
    "still blocked where they were",
  );
  assert.equal(env.core.store.persons.get(erin)?.role, "blocked");
  await env.client.call("channels.unblock", { id: blocks[0]?.id ?? "" });
  assert.equal((await env.client.call("contacts.block", { person: erin, blocked: false })).role, "contact");
  assert.ok(!(await list()).some((b) => b.address === "7005"));
  await env.client.call("channels.set", { id: "mail", channel: null });
});

test("what someone sent and nobody read yet leaves with the block, however they were typed", async () => {
  const { inbox } = env.core.store.channels;
  const add = (external_id: string, sender: { id: string; name: string; handle: string }) =>
    inbox.add("tg", { external_id, conversation: sender.id, sender, text: "still waiting", private: true });
  add("frank-1", { id: "7006", name: "Frank", handle: "frank_acme" });
  add("gina-1", { id: "7007", name: "Gina", handle: "gina_acme" });
  await block("@Frank_Acme");
  assert.equal(inbox.get("tg", "frank-1"), undefined);
  const gina = inbox.get("tg", "gina-1");
  assert.ok(gina, "nobody else's");
  inbox.forget(gina.id);
  // Their id was learned from it, so another username does not get through.
  tg.message({ id: 7006, name: "Frank", username: "frank_two" }, "words-renamed");
  await waitFor(async () => (await list()).find((b) => b.address === "@frank_acme")?.dropped === 1, "dropped");
  await env.client.call("channels.unblock", { id: (await list()).find((b) => b.address === "@frank_acme")?.id ?? "" });
});

test("the block and its count hold after a restart, for what came while APX was off too", async () => {
  const before = (await list())[0]?.dropped ?? 0;
  await env.core.close();
  tg.message(MALLORY, "words-while-off");
  await boot();
  await waitFor(async () => (await list())[0]?.dropped === before + 1, "dropped after the restart");
  assert.ok(!read("words-while-off"));
});

test("a request to talk closes when its sender is blocked, and its notice with it", async () => {
  await env.client.call("channels.set", { id: "tg", channel: { ...(await config()), strangers: "pair" } });
  await running();
  const trent = { id: 7003, name: "Trent" };
  tg.message(trent, "let me in");
  await waitFor(async () => (await env.client.call("pairing.list", {})).requests.length === 1, "a request");
  await block(String(trent.id));
  assert.deepEqual((await env.client.call("pairing.list", {})).requests, []);
  const open = (await env.client.call("notifications.list", {})).notifications.filter((n) => !n.read_at);
  assert.ok(!JSON.stringify(open).includes("Trent"));
});

const config = async () => {
  const c = (await env.client.call("channels.list", {})).channels[0];
  assert.ok(c);
  return { type: c.type, agent_id: c.agent_id, rooms: c.rooms };
};

test("several at once: each that cannot be read says why, and the owner's own address is never blocked", async () => {
  const r = await block("@carol_acme", "7777", "no spaces allowed", String(OWNER.id));
  assert.deepEqual(
    r.blocks.map((b) => b.address),
    ["@carol_acme", "7777"],
  );
  assert.deepEqual(
    r.refused.map((x) => x.address),
    ["no spaces allowed", String(OWNER.id)],
  );
  const again = await block("@CAROL_acme");
  assert.equal(again.blocks[0]?.id, r.blocks[0]?.id, "the same address is one row");
  await assert.rejects(env.client.call("contacts.block", { person: OWNER_ID, blocked: true }), /yourself/);
});

test("only the owner: an agent, a chat on a channel, a flow and an outside app are refused", async () => {
  const id = (await list())[0]?.id ?? "";
  const person = env.core.store.persons.byAddress("tg", String(ANA.id))?.id ?? OWNER_ID;
  const made = await env.client.call("clients.create", { name: "Acme app", scopes: ["chat"] });
  const app = new ApxClient({ url: env.core.url, clientToken: made.token });
  const base = { transport: "internal", role: "panel", session: undefined } as const;
  const agent = { id: "superagent", run_id: "run_x", thread_id: "home" };
  // The owner's approval of an agent's call makes it theirs, but it still carries who asked.
  const callers = {
    agent: { ...base, actor: "agent", agent },
    "an approved agent": { ...base, actor: "human", agent },
    "a contact's chat": { ...base, actor: "human", channel: { id: "tg" } },
    flow: { ...base, actor: "human", flowEvent: { flow: "f", event: "e" } },
  };
  for (const [method, params] of [
    ["channels.block", { channel: "tg", addresses: ["@dave_acme"] }],
    ["channels.unblock", { id }],
    ["contacts.block", { person, blocked: true }],
    ["contacts.set", { name: "Dave", role: "blocked" }],
  ] as const) {
    for (const [who, ctx] of Object.entries(callers)) {
      const r = await env.core.dispatch(method, params, ctx as never, randomUUID());
      assert.match(r.ok ? "" : r.error.message, /owner|person|human/i, `${method}: ${who}`);
    }
    await assert.rejects(app.call(method, params as never), /outside what Acme app may do/, `${method}: outside app`);
  }
  assert.ok((await list()).some((b) => b.id === id));
  assert.ok(!(await list()).some((b) => b.address === "@dave_acme"));
  // Someone new has no address to put on the list yet, so not even the owner makes them blocked.
  await assert.rejects(env.client.call("contacts.set", { name: "Dave", role: "blocked" }), /no address yet.*Blocked/);
  assert.ok(!env.core.store.persons.list().some((p) => p.name === "Dave"), "nobody was made");
  // Nor may an outside app read who is blocked, or how an agent is told to treat people.
  for (const [method, params] of [
    ["channels.blocks", { channel: "tg" }],
    ["channels.guide", { agent: "superagent" }],
  ] as const) {
    await assert.rejects(app.call(method, params as never), /outside what Acme app may do/, method);
    await env.client.call(method, params as never);
  }
});
