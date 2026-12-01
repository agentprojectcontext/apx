import assert from "node:assert/strict";
import { test } from "node:test";
import { AUDIENCE_CONSULT, consultReply, PUBLISH_CONSULT } from "../domain/audience-consult.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, waitFor } from "../testkit/platform.ts";
import { discordAdapter } from "./discord.ts";
import { fakeDiscord } from "./fake-discord.test-support.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { fakeWhatsApp } from "./fake-whatsapp.test-support.ts";
import { telegramAdapter } from "./telegram.ts";
import { whatsappAdapter } from "./whatsapp.ts";

const TOKEN = "MTIzNDU2.fake.discord-token";
const PERSON = { id: "555", name: "Visitor" };
const ROOM = "777";
const BURST = 2600;
const ANSWER = "Use a Map for lookup by key.";

test("Discord returns only an approved consultation to its original message", async (t) => {
  const dc = await fakeDiscord(TOKEN);
  const timers = manualTimers();
  const llm = scriptedLlm((req, { system, said, afterTool }) => {
    const unavailable = /Usage unavailable for this reply\?\n<\/room_message>\s*Answer this last message/.test(said);
    const measured = /What was the usage for this reply\?\n<\/room_message>\s*Answer this last message/.test(said);
    const otherChats = /Usage from other chats\?\n<\/room_message>\s*Answer this last message/.test(said);
    if (system.includes("tool-free consultation")) {
      assert.equal(req.tools.length, 0);
      assert.equal(req.messages.length, 2);
      assert.doesNotMatch(said, /private fixture|Earlier room context|Visitor|555/);
      if (said.includes("unsafe")) return say('{"decision":"reply","text":"Write to user@example.com"}');
      if (said.includes("decline")) return say('{"decision":"silence","text":"do not pass this through"}');
      return say(JSON.stringify({ decision: "reply", text: ANSWER }));
    }
    if (afterTool) {
      const parrotsApproved = /Which structure fits a key lookup\?\n<\/room_message>\s*Answer this last message/.test(
        said,
      );
      const text = measured ? "10 input tokens, 7 output tokens." : parrotsApproved ? ANSWER : PUBLISH_CONSULT;
      return unavailable ? say(text) : { ...say(text), usage: { input: 57, output: 9 } };
    }
    if (!req.tools.some((tool) => tool.function.name === AUDIENCE_CONSULT)) return say("No consultation offered.");
    return {
      ...callTool("consult", AUDIENCE_CONSULT, {
        kind: unavailable || measured || otherChats ? "usage" : "public_answer",
      }),
      usage: { input: 23, output: 3 },
    };
  });
  const env = await startCore({
    llm,
    aux: true,
    roomBurstMs: BURST,
    roomTimers: timers,
    channelAdapters: { discord: (c, token) => discordAdapter(c, token, dc.urls) },
  });
  t.after(async () => {
    await env.core.close();
    await dc.close();
    await env.cleanup();
  });
  const health = await env.client.call("system.health", {});
  assert.equal(health.code_sha, env.core.identity.code_sha);
  t.diagnostic(`Running core: ${health.code_sha}`);
  const set = async (account?: boolean, room?: boolean, mode: "mention" | "read" = "mention", owner_only = false) => {
    await env.client.call("channels.set", {
      id: "dc",
      ...((await env.client.call("channels.list", {})).channels.length ? {} : { token: TOKEN }),
      channel: {
        type: "discord",
        agent_id: "superagent",
        ...(account !== undefined ? { audience_consult: account } : {}),
        knowledge: "private fixture",
        owner_only,
        rooms: {
          rooms: [{ id: ROOM, name: "help", mode, ...(room !== undefined ? { audience_consult: room } : {}) }],
          limits: { user_cooldown_s: 0 },
        },
      },
    });
    await waitFor(
      async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running",
      "Discord ready",
    );
  };
  const send = async (text: string) => {
    const armed = timers.armed();
    const last = env.core.store.threads.byConversation("dc", ROOM);
    const prev = last && env.core.store.runs.latestId(last.id);
    const external = dc.message(PERSON, text, { room: ROOM, mention: true });
    await waitFor(() => timers.armed() > armed, "room burst armed");
    timers.tick(BURST);
    const thread = await waitFor(() => env.core.store.threads.byConversation("dc", ROOM), "room exists");
    await waitFor(
      () => env.core.store.runs.latestId(thread.id) !== prev && env.core.store.runs.latestId(thread.id),
      "new turn",
    );
    await env.settle(thread.id);
    return { external, thread: thread.id };
  };
  await set(undefined, true);
  dc.message(PERSON, "Earlier room context", { room: ROOM });
  const { external, thread: firstThread } = await send("Which structure fits a key lookup?");
  const first = env.core.store.runs.list(firstThread)[0];
  assert.ok(first);
  const parent = await env.client.call("threads.get", { thread: firstThread });
  const record = parent.messages.flatMap((message) => message.parts).find((part) => part.type === "subthread");
  assert.ok(record);
  const child = await env.client.call("threads.get", { thread: record.thread_id });
  assert.equal(child.thread.parent_id, firstThread);
  assert.equal(child.thread.channel, undefined);
  assert.deepEqual(child.runs, []);
  assert.deepEqual(
    child.messages.flatMap((message) => message.parts),
    [
      { type: "text", text: "Which structure fits a key lookup?" },
      { type: "text", text: ANSWER },
    ],
  );
  await assert.rejects(env.client.call("threads.send", { thread: record.thread_id, text: "Continue" }), /read-only/);
  const approved = consultReply(env.core.store, first);
  assert.equal(approved?.body.text, ANSWER);
  assert.equal(consultReply(env.core.store, { ...first, thread_id: "home" }), undefined);
  env.core.channels.afterRun(first);
  await waitFor(() => dc.messagesTo(ROOM).some((m) => m.body.content === ANSWER), "approved Discord answer");
  const post = dc.messagesTo(ROOM).find((m) => m.body.content === ANSWER);
  assert.deepEqual(post?.body.message_reference, { message_id: external, fail_if_not_exists: true });
  const { thread, external: usageMessage } = await send("What was the usage for this reply?");
  await waitFor(() => dc.messagesTo(ROOM).length === 2, "usage reply delivered");
  const runId = env.core.store.runs.latestId(thread);
  assert.ok(runId);
  const u = env.core.store.runs.get(runId)?.usage;
  assert.deepEqual([u?.input, u?.output], [80, 12]);
  assert.match(String(dc.messagesTo(ROOM)[1]?.body.content), /80\D+12/);
  assert.deepEqual(dc.messagesTo(ROOM)[1]?.body.message_reference, {
    message_id: usageMessage,
    fail_if_not_exists: true,
  });
  await send("unsafe question");
  await send("decline this question");
  await send("Usage unavailable for this reply?");
  const other = await send("Usage from other chats?");
  const rejected = env.core.store.runs.list(other.thread)[0];
  assert.ok(rejected);
  assert.match(env.core.store.runs.steps(rejected.id)[0]?.result ?? "", /No reply approved/);
  assert.deepEqual(
    dc
      .messagesTo(ROOM)
      .slice(2)
      .map((m) => m.body.content),
    [],
  );
  assert.equal(env.core.store.runs.list("home").length, 0);
  await set(true, false);
  assert.equal(
    consultReply(env.core.store, first),
    undefined,
    "a previously approved reply cannot be sent after a room blocks it",
  );
  await send("room blocked");
  await waitFor(() => dc.messagesTo(ROOM).length === 3, "ordinary reply after room opt-out");
  await set(false, true);
  await send("account blocked");
  await waitFor(() => dc.messagesTo(ROOM).length === 4, "ordinary reply after account opt-out");
  assert.ok(
    dc
      .messagesTo(ROOM)
      .slice(2)
      .every((m) => m.body.content === "No consultation offered."),
  );
  async function failedReply(threadId: string, reason: RegExp) {
    const run = env.core.store.runs.list(threadId)[0];
    assert.ok(run?.message_id);
    const messageId = run.message_id;
    const row = await waitFor(() => {
      const row = env.core.store.channels.outbox.latestFor(messageId);
      return row?.state === "failed" ? row : undefined;
    }, "consultation permanently refused");
    assert.match(row.error ?? "", reason);
    assert.equal(dc.messagesTo(ROOM).length, 4);
  }
  await set(true, true);
  dc.failures.set(`POST /channels/${ROOM}/messages`, [{ status: 400, body: { message: "Unknown Message" } }]);
  await failedReply((await send("Question whose message is gone")).thread, /Unknown Message/);

  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  dc.beforeReply.set(`GET /channels/${ROOM}`, async () => {
    entered.resolve();
    await release.promise;
  });
  const pending = await send("Question before revocation");
  try {
    await waitFor(() => !dc.beforeReply.has(`GET /channels/${ROOM}`), "Discord lookup in flight");
    await entered.promise;
    await set(true, true, "mention", true);
  } finally {
    release.resolve();
  }
  await failedReply(pending.thread, /no longer approved/);
  await set(true, true, "read");
  assert.equal(consultReply(env.core.store, first), undefined, "read-only rooms cannot publish even after opt-in");
});

test("a contact's Discord DM inherits the account and an explicit denial removes the consultation", async (t) => {
  const dc = await fakeDiscord(TOKEN);
  const llm = scriptedLlm((req, { system, afterTool }) => {
    if (system.includes("tool-free consultation")) return say(JSON.stringify({ decision: "reply", text: ANSWER }));
    if (afterTool) return say(PUBLISH_CONSULT);
    return req.tools.some((tool) => tool.function.name === AUDIENCE_CONSULT)
      ? callTool("consult", AUDIENCE_CONSULT, { kind: "public_answer" })
      : say("No consultation offered.");
  });
  const env = await startCore({
    llm,
    aux: true,
    channelAdapters: { discord: (c, token) => discordAdapter(c, token, dc.urls) },
  });
  t.after(async () => {
    await env.core.close();
    await dc.close();
    await env.cleanup();
  });
  await env.client.call("channels.set", {
    id: "dc",
    token: TOKEN,
    channel: { type: "discord", agent_id: "superagent", audience_consult: true },
  });
  const person = await env.client.call("contacts.set", { name: PERSON.name, role: "contact" });
  env.core.store.persons.link(person.id, { channel: "dc", external_id: PERSON.id });
  await waitFor(
    async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running",
    "Discord ready",
  );
  const dm = dc.dm(PERSON.id);
  assert.notEqual(dm, PERSON.id);
  dc.message(PERSON, "What is a map?");
  await waitFor(() => dc.messagesTo(dm).some((m) => m.body.content === ANSWER), "approved DM");
  await env.client.call("contacts.set", { id: person.id, name: person.name, perms: { audience_consult: false } });
  dc.message(PERSON, "What is a stack?");
  await waitFor(
    () => dc.messagesTo(dm).some((m) => m.body.content === "No consultation offered."),
    "ordinary DM after denial",
  );
  assert.deepEqual(
    dc.messagesTo(dm).map((m) => m.body.content),
    [ANSWER, "No consultation offered."],
  );
});

test("a WhatsApp group on the owner's line cannot consult until it can speak", async (t) => {
  const wa = fakeWhatsApp();
  const group = "120363000000000001@g.us";
  const who = { phone: "5491100000002@s.whatsapp.net", name: PERSON.name };
  wa.joinGroup(group, "Acme help");
  const timers = manualTimers();
  const llm = scriptedLlm((req, { system, afterTool }) => {
    if (system.includes("tool-free consultation")) return say(JSON.stringify({ decision: "reply", text: ANSWER }));
    if (afterTool) return say(PUBLISH_CONSULT);
    return req.tools.some((tool) => tool.function.name === AUDIENCE_CONSULT)
      ? callTool("consult", AUDIENCE_CONSULT, { kind: "public_answer" })
      : say("No consultation offered.");
  });
  const env = await startCore({
    llm,
    aux: true,
    roomBurstMs: BURST,
    roomTimers: timers,
    channelAdapters: {
      whatsapp: (c) =>
        whatsappAdapter({
          dir: `${env.home}/wa`,
          selfOwner: c.self_owner === true,
          rooms: [group],
          lib: async () => wa.lib,
        }),
    },
  });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const get = async () => (await env.client.call("channels.list", {})).channels[0];
  const set = (as_owner: boolean) =>
    env.client.call("channels.set", {
      id: "wa",
      channel: {
        type: "whatsapp",
        agent_id: "superagent",
        self_owner: true,
        audience_consult: true,
        rooms: { as_owner, rooms: [{ id: group, name: "Acme help", mode: "always" }] },
      },
    });
  await set(false);
  await waitFor(async () => Boolean((await get())?.qr), "QR for fixture");
  wa.scan();
  await waitFor(async () => (await get())?.status === "running", "WhatsApp linked");
  wa.message(who, "What is a map?", { group });
  const thread = await waitFor(() => env.core.store.threads.byConversation("wa", group), "read-only group retained");
  assert.equal(env.core.store.runs.latestId(thread.id), undefined);
  assert.equal(wa.sent.filter((s) => s.jid === group).length, 0);
  await set(true);
  await waitFor(async () => (await get())?.status === "running", "WhatsApp ready again");
  const armed = timers.armed();
  wa.message(who, "What would you use for lookup?", { group });
  await waitFor(() => timers.armed() > armed, "group burst armed");
  timers.tick(BURST);
  await waitFor(() => wa.sent.some((s) => s.jid === group && s.content.text === ANSWER), "approved WhatsApp answer");
  assert.deepEqual(
    wa.sent.filter((s) => s.jid === group).map((s) => s.content.text),
    [ANSWER],
  );
  const contact = await env.client.call("contacts.set", { name: who.name, role: "contact" });
  env.core.store.persons.link(contact.id, { channel: "wa", external_id: who.phone });
  wa.message(who, "", {
    content: {
      buttonsMessage: {
        contentText: "Which answer explains the structure?",
        buttons: [{ buttonId: "action", buttonText: { displayText: ANSWER } }],
      },
    },
  });
  await waitFor(() => wa.sent.some((s) => s.jid === who.phone), "consultation returned as text");
  assert.deepEqual(
    wa.sent.filter((s) => s.jid === who.phone).map((s) => s.content),
    [{ text: ANSWER }],
  );
});

test("a Telegram consultation requires the original message and uses the same chat", async (t) => {
  const token = "123456:TEST-consult-token";
  const tg = await fakeTelegram(token);
  const llm = scriptedLlm((_req, { system, afterTool }) => {
    if (system.includes("tool-free consultation")) return say(JSON.stringify({ decision: "reply", text: ANSWER }));
    return afterTool ? say(PUBLISH_CONSULT) : callTool("consult", AUDIENCE_CONSULT, { kind: "public_answer" });
  });
  const env = await startCore({
    llm,
    aux: true,
    channelAdapters: { telegram: (c, token) => telegramAdapter(c, token, tg.url) },
  });
  t.after(async () => {
    await env.core.close();
    await tg.close();
    await env.cleanup();
  });
  const who = { id: 2002, name: PERSON.name };
  await env.client.call("channels.set", {
    id: "tg",
    token,
    channel: { type: "telegram", agent_id: "superagent", audience_consult: true },
  });
  const contact = await env.client.call("contacts.set", { name: who.name, role: "contact" });
  env.core.store.persons.link(contact.id, { channel: "tg", external_id: String(who.id) });
  const source = tg.message(who, "Which data structure finds a value by key?");
  const post = await waitFor(() => tg.messagesTo(who.id).find((p) => p.body.text === ANSWER), "consultation received");
  assert.deepEqual(post.body.reply_parameters, { message_id: source, allow_sending_without_reply: false });
});
