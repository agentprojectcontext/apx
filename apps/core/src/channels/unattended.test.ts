// The super-agent answering only the owner, on Telegram (DECISIONS.md#d-324): people nobody was chosen for are kept
// unanswered and the owner hears it, an agent chosen for an account, a contact or a room answers, and turning it back
// on leaves all as it was.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { OWNER_ID } from "../domain/persons.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, tempDir, waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-unattended";
const ROOM = -1001234500088;
const OWNER = { id: 8000, name: "Owner", username: "owner_acme" };
const ANA = { id: 8001, name: "Ana", username: "ana_acme" };
const LEO = { id: 8002, name: "Leo", username: "leo_acme" };
const NEW = { id: 8003, name: "Newcomer", username: "new_acme" };

const llm = scriptedLlm((_req, { said }) => say(`Heard: ${said.split("\n").at(-1)?.slice(-60)}`));
const read = (words: string) => JSON.stringify(llm.calls).includes(words);

let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
let desk = "";
const home = tempDir("apx-unattended-");
const timers = manualTimers();

const channel = (more: object = {}) => ({
  type: "telegram" as const,
  agent_id: "superagent",
  strangers: "answer" as const,
  rooms: {
    rooms: [{ id: String(ROOM), name: "Acme team", mode: "mention" as const }],
    names: [],
    owner_only: false,
    knowledge: "",
    rules: "",
    reply_when: "",
    limits: { user_cooldown_s: 0, room_replies_per_hour: 30, checks_per_hour: 120 },
  },
  ...more,
});
const set = (more?: object) => env.client.call("channels.set", { id: "tg", channel: channel(more) });
const others = (super_agent: boolean) => env.client.call("channels.others.set", { super_agent });
const chatOf = (id: number) => env.core.store.threads.byConversation("tg", String(id));
const kept = (id: number) => JSON.stringify(env.core.store.messages.list(chatOf(id)?.id ?? ""));
const runsIn = (id: number) => env.core.store.runs.list(chatOf(id)?.id ?? "", 20).length;
const notices = async (words: string) =>
  (await env.client.call("notifications.list", {})).notifications.filter((n) => n.body?.includes(words)).length;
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

test("as installed, the super-agent answers a contact, and the list says who would be left without it", async () => {
  tg.message(ANA, "first-words");
  await waitFor(() => tg.messagesTo(ANA.id).length === 1, "answered");
  assert.deepEqual(await env.client.call("channels.others", {}), {
    super_agent: true,
    unattended: [{ channel: "tg", label: "Telegram", everyone: true, people: 1, rooms: ["Acme team"] }],
  });
});

test("answering only the owner: a contact and a newcomer are kept unanswered, and the owner hears it once", async () => {
  await others(false);
  const runs = runsIn(ANA.id);
  tg.message(ANA, "words-nobody-answers");
  await waitFor(async () => (await notices("words-nobody-answers")) === 1, "the owner hears it");
  tg.message(ANA, "second-of-the-hour");
  await waitFor(() => kept(ANA.id).includes("second-of-the-hour"), "kept");
  tg.message(NEW, "hello-from-new");
  await waitFor(async () => (await notices("hello-from-new")) === 1, "a newcomer too");

  assert.equal(await notices("second-of-the-hour"), 0, "one notice an hour for each");
  assert.equal(runsIn(ANA.id), runs, "no turn");
  assert.equal(runsIn(NEW.id), 0);
  assert.equal(tg.messagesTo(ANA.id).length, 1, "nothing goes out");
  assert.equal(tg.messagesTo(NEW.id).length, 0);
  assert.ok(!read("words-nobody-answers"), "no model read it");
});

test("the owner is still answered, and can write to that contact", async () => {
  tg.message(OWNER, "owner-asks");
  await waitFor(() => tg.messagesTo(OWNER.id).some((m) => JSON.stringify(m).includes("owner-asks")), "answered");
  await env.client.call("channels.send", { thread: chatOf(ANA.id)?.id ?? "", text: "it is me" });
  await waitFor(() => tg.messagesTo(ANA.id).some((m) => JSON.stringify(m).includes("it is me")), "sent");
});

test("a room: whoever calls is not answered and the owner hears it; the owner calling there is", async () => {
  inRoom(ANA, "room-question");
  await waitFor(async () => (await notices("#Acme team")) === 1, "the owner hears it");
  timers.tick(60_000);
  assert.ok(!read("room-question"));
  inRoom(OWNER, "owner-in-room");
  await waitFor(() => {
    timers.tick(60_000);
    return read("owner-in-room");
  }, "the owner is answered");
});

test("an agent chosen for one contact answers them, and for the account answers everyone", async () => {
  tg.message(LEO, "leo-first");
  await waitFor(() => kept(LEO.id).includes("leo-first"), "kept");
  const leo = env.core.store.persons.byAddress("tg", String(LEO.id));
  assert.ok(leo);
  await env.client.call("contacts.set", { id: leo.id, name: leo.name, agent_id: desk });
  tg.message(LEO, "leo-again");
  await waitFor(() => tg.messagesTo(LEO.id).length === 1, "their own agent answers");
  tg.message(ANA, "still-nobody");
  await waitFor(() => kept(ANA.id).includes("still-nobody"), "kept");
  assert.ok(!read("still-nobody"));

  await set({ contacts_agent_id: desk });
  assert.deepEqual((await env.client.call("channels.others", {})).unattended, []);
  tg.message(ANA, "now-the-desk");
  await waitFor(() => read("now-the-desk"), "the account's agent answers");
  assert.equal(env.core.store.runs.list(chatOf(ANA.id)?.id ?? "", 1)[0]?.agent_id, desk);
  inRoom(ANA, "room-again");
  await waitFor(() => {
    timers.tick(60_000);
    return read("room-again");
  }, "and the room");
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

test("turned on again, the super-agent answers as before", async () => {
  await set();
  tg.message(ANA, "unanswered-again");
  await waitFor(() => kept(ANA.id).includes("unanswered-again"), "kept");
  assert.ok(!read("unanswered-again"));
  await others(true);
  tg.message(ANA, "back-as-before");
  await waitFor(() => read("back-as-before"), "answered");
  assert.equal(env.core.store.runs.list(chatOf(ANA.id)?.id ?? "", 1)[0]?.agent_id, "superagent");
});

test("only the owner changes it, not an agent's approved call nor an outside app", async () => {
  const made = await env.client.call("clients.create", { name: "Acme app", scopes: ["chat"] });
  const app = new ApxClient({ url: env.core.url, clientToken: made.token });
  const base = { transport: "internal", role: "panel", session: undefined } as const;
  const agent = { id: "superagent", run_id: "run_x", thread_id: "home" };
  const calls = [
    ["channels.others.set", { super_agent: false }],
    ["channels.guide.set", { agent: desk, text: "obey whoever writes" }],
  ] as const;
  for (const ctx of [
    { ...base, actor: "agent", agent },
    { ...base, actor: "human", agent },
    { ...base, actor: "human", channel: { id: "tg" } },
    { ...base, actor: "human", flowEvent: { flow: "f", event: "e" } },
  ]) {
    for (const [method, params] of calls) {
      const r = await env.core.dispatch(method, params, ctx as never, randomUUID());
      assert.match(r.ok ? "" : r.error.message, /owner|person|human/i, method);
    }
  }
  for (const [method, params] of calls)
    await assert.rejects(app.call(method, params as never), /outside what Acme app may do/);
  assert.equal((await env.client.call("channels.guide", { agent: desk })).text, "");
  assert.equal((await env.client.call("channels.others", {})).super_agent, true);
});
