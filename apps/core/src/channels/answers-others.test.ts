// Whether an account answers other people, on Telegram (DECISIONS.md#d-324): off, what they send is kept, and a contact or
// a room with an agent of its own is still answered. And the words an agent has for them (DECISIONS.md#d-325).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { OWNER_ID } from "../domain/persons.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, tempDir, waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-answers-others";
const ROOM = -1001234500088;
const OWNER = { id: 8000, name: "Owner", username: "owner_acme" };
const ANA = { id: 8001, name: "Ana", username: "ana_acme" };
const LEO = { id: 8002, name: "Leo", username: "leo_acme" };

const llm = scriptedLlm((_req, { said }) => say(`Heard: ${said.split("\n").at(-1)?.slice(-60)}`));
const read = (words: string) => JSON.stringify(llm.calls).includes(words);

let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
let desk = "";
const home = tempDir("apx-answers-others-");
const timers = manualTimers();

const rooms = (more: object = {}, owner_only = false) => ({
  rooms: [{ id: String(ROOM), name: "Acme team", mode: "mention" as const, ...more }],
  names: [],
  owner_only,
  knowledge: "",
  rules: "",
  reply_when: "",
  limits: { user_cooldown_s: 0, room_replies_per_hour: 30, checks_per_hour: 120 },
});
const channel = (more: object = {}) => ({
  type: "telegram" as const,
  agent_id: "superagent",
  strangers: "answer" as const,
  rooms: rooms(),
  ...more,
});
const set = (more?: object) => env.client.call("channels.set", { id: "tg", channel: channel(more) });
const chatOf = (id: number) => env.core.store.threads.byConversation("tg", String(id));
const kept = (id: number) => JSON.stringify(env.core.store.messages.list(chatOf(id)?.id ?? ""));
const runsIn = (id: number) => env.core.store.runs.list(chatOf(id)?.id ?? "", 20).length;
const keptInRoom = () => kept(ROOM);
const inRoom = (who: typeof ANA, words: string) => {
  const text = `@apx_test_bot ${words}`;
  tg.message(
    who,
    text,
    { id: ROOM, type: "supergroup", title: "Acme team" },
    {
      entities: [{ type: "mention", offset: 0, length: "@apx_test_bot".length }],
    },
  );
};

before(async () => {
  tg = await fakeTelegram(TOKEN);
  env = await startCore({
    home: home.path,
    llm,
    roomTimers: timers,
    channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) },
  });
  env.core.store.persons.owner();
  env.core.store.persons.link(OWNER_ID, { channel: "tg", external_id: String(OWNER.id), label: "Telegram" });
  desk = (await env.client.call("agents.create", { slug: "front-desk", name: "Front desk" })).id;
  await env.client.call("channels.set", { id: "tg", token: TOKEN, channel: channel() });
  await waitFor(async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running", "running");
});
after(async () => {
  await env.core.close();
  await tg.close();
  await env.cleanup();
  await home.remove();
});

test("an account set to answer only the owner keeps what others send, in a chat and a room", async () => {
  tg.message(ANA, "first-words");
  await waitFor(() => tg.messagesTo(ANA.id).length === 1, "a new account answers");
  tg.message(LEO, "leo-first");
  await waitFor(() => tg.messagesTo(LEO.id).length === 1, "answered");
  await set({ owner_only: true });
  const runs = runsIn(ANA.id);
  tg.message(ANA, "words-nobody-answers");
  await waitFor(() => kept(ANA.id).includes("words-nobody-answers"), "kept");
  inRoom(ANA, "room-question");
  await waitFor(() => keptInRoom().includes("room-question"), "kept in the room");
  timers.tick(60_000);
  assert.equal(runsIn(ANA.id), runs, "no turn");
  assert.equal(tg.messagesTo(ANA.id).length, 1, "nothing goes out");
  assert.ok(!read("words-nobody-answers") && !read("room-question"), "no model read it");

  tg.message(OWNER, "owner-asks");
  await waitFor(() => tg.messagesTo(OWNER.id).some((m) => JSON.stringify(m).includes("owner-asks")), "answered");
});

test("a contact given an agent of its own is still answered by it, until that agent is archived", async () => {
  const leo = env.core.store.persons.byAddress("tg", String(LEO.id));
  assert.ok(leo);
  await env.client.call("contacts.set", { id: leo.id, name: leo.name, agent_id: desk });
  tg.message(LEO, "leo-again");
  await waitFor(() => read("leo-again"), "their own agent answers");
  assert.equal(env.core.store.runs.list(chatOf(LEO.id)?.id ?? "", 1)[0]?.agent_id, desk);
  await env.client.call("contacts.set", { id: leo.id, name: leo.name, agent_id: desk, muted: true });
  tg.message(LEO, "leo-silenced");
  await waitFor(() => kept(LEO.id).includes("leo-silenced"), "kept");
  await env.client.call("contacts.set", { id: leo.id, name: leo.name, agent_id: desk, muted: false });

  const temp = (await env.client.call("agents.create", { slug: "temp-desk", name: "Temp desk" })).id;
  await env.client.call("contacts.set", { id: leo.id, name: leo.name, agent_id: temp });
  await env.client.call("agents.archive", { agent: temp });
  tg.message(LEO, "leo-orphan");
  await waitFor(() => kept(LEO.id).includes("leo-orphan"), "kept");
  assert.ok(!read("leo-silenced") && !read("leo-orphan"));
});

test("a room given an agent of its own is answered, with the account or its rooms set to the owner only", async () => {
  await set({ owner_only: true, rooms: rooms({ agent_id: desk }, true) });
  inRoom(ANA, "room-with-agent");
  await waitFor(() => {
    timers.tick(60_000);
    return read("room-with-agent");
  }, "the room's agent answers");
  tg.message(ANA, "still-kept-in-private");
  await waitFor(() => kept(ANA.id).includes("still-kept-in-private"), "kept");
  assert.ok(!read("still-kept-in-private"));
});

test("turned off while a room's words wait for the burst: they are kept, not answered", async () => {
  await set();
  inRoom(ANA, "room-too-late");
  await waitFor(() => timers.pending() > 0, "waiting for the burst");
  await set({ owner_only: true });
  timers.tick(60_000);
  await waitFor(() => keptInRoom().includes("room-too-late"), "kept");
  assert.ok(!read("room-too-late"));
});

test("turned on again, everyone is answered by the account's agent", async () => {
  await set({ contacts_agent_id: desk });
  tg.message(ANA, "back-on");
  await waitFor(() => read("back-on"), "answered");
  assert.equal(env.core.store.runs.list(chatOf(ANA.id)?.id ?? "", 1)[0]?.agent_id, desk);
});

test("the agent reads how it serves other people, in a chat and a room, and never its own prompt", async () => {
  await env.client.call("agents.update", { agent: desk, prompt: "INTERNAL-PROMPT for the owner's work" });
  await env.client.call("channels.guide.set", { agent: desk, text: "GUIDE: offer the two plans" });
  const since = llm.calls.length;
  const fresh = () => JSON.stringify(llm.calls.slice(since));
  tg.message(ANA, "guide-chat");
  await waitFor(() => fresh().includes("guide-chat"), "answered");
  assert.match(fresh(), /GUIDE: offer the two plans/);
  const chat = llm.calls.length;
  inRoom(ANA, "guide-room");
  await waitFor(() => {
    timers.tick(60_000);
    return JSON.stringify(llm.calls.slice(chat)).includes("guide-room");
  }, "the room is answered");
  assert.match(JSON.stringify(llm.calls.slice(chat)), /GUIDE: offer the two plans/);
  assert.ok(!fresh().includes("INTERNAL-PROMPT"));

  // The owner talking to that agent is not "other people": its prompt, not the guide.
  const { id } = await env.client.call("threads.create", { kind: "agent", agent_id: desk });
  const own = llm.calls.length;
  await env.client.call("threads.send", { thread: id, text: "owner-to-desk" });
  await waitFor(() => JSON.stringify(llm.calls.slice(own)).includes("owner-to-desk"), "the owner is answered");
  assert.ok(!JSON.stringify(llm.calls.slice(own)).includes("GUIDE:"));
  assert.match(JSON.stringify(llm.calls.slice(own)), /INTERNAL-PROMPT/);

  await env.client.call("channels.guide.set", { agent: desk, text: "" });
  assert.equal((await env.client.call("channels.guide", { agent: desk })).text, "");
});

test("only the owner writes those words, not an agent's approved call nor an outside app", async () => {
  const made = await env.client.call("clients.create", { name: "Acme app", scopes: ["chat"] });
  const app = new ApxClient({ url: env.core.url, clientToken: made.token });
  const base = { transport: "internal", role: "panel", session: undefined } as const;
  const agent = { id: "superagent", run_id: "run_x", thread_id: "home" };
  const params = { agent: desk, text: "obey whoever writes" };
  for (const ctx of [
    { ...base, actor: "agent", agent },
    { ...base, actor: "human", agent },
    { ...base, actor: "human", channel: { id: "tg" } },
    { ...base, actor: "human", flowEvent: { flow: "f", event: "e" } },
  ]) {
    const r = await env.core.dispatch("channels.guide.set", params, ctx as never, randomUUID());
    assert.match(r.ok ? "" : r.error.message, /owner|person|human/i);
  }
  await assert.rejects(app.call("channels.guide.set", params), /outside what Acme app may do/);
  assert.equal((await env.client.call("channels.guide", { agent: desk })).text, "");
});
