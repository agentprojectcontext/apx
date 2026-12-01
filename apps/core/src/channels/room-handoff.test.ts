// DECISIONS.md#d-213: a room's turn has no tools. When the owner asks there for something that needs them, the room
// answer ends with HANDOFF: that line never reaches the room, and the owner's own message (never a member's) is done in
// Home and answered in private.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { AUDIENCE_CONSULT, PUBLISH_CONSULT } from "../domain/audience-consult.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { handoffAnswer } from "../engine/room-handoff.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, waitFor } from "../testkit/platform.ts";
import { discordAdapter } from "./discord.ts";
import { fakeDiscord } from "./fake-discord.test-support.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TG_TOKEN = "123456:TEST-handoff";
const DC_TOKEN = "MTIzNDU2.fake.discord-handoff";
const OWNER_TG = { id: 4004, name: "Owner", username: "owner_acme" };
const ANA_TG = { id: 5005, name: "Ana", username: "ana_acme" };
const OWNER_DC = { id: "444", name: "Owner" };
const PUBLIC_QUESTION = "Consultá al superagente y explicame qué es un webhook. Respondé acá.";
const PUBLIC_ANSWER = "A webhook sends an HTTP request when an event happens.";
const GROUP = -1001234500077;
const ROOM = "8101";

const roomSaid = (content: unknown) =>
  [...String(content).matchAll(/<room_message(?:\s[^>]*)?>([\s\S]*?)<\/room_message>/g)].at(-1)?.[1]?.trim() ?? "";

const llm = scriptedLlm((req, { system, said }) => {
  if (system.includes("tool-free consultation"))
    return said.includes("private tasks")
      ? say('{"decision":"silence"}')
      : say(JSON.stringify({ decision: "reply", text: PUBLIC_ANSWER }));
  if (system.includes(", answering in #")) {
    if (String(req.messages.at(-1)?.content).includes("No reply was approved")) return say("HANDOFF");
    if (String(req.messages.at(-1)?.content).includes("write only PUBLISH_CONSULT")) {
      assert.match(said, /Consultá al superagente/);
      assert.deepEqual(req.tools, []);
      return say(PUBLISH_CONSULT);
    }
    const last = roomSaid(req.messages.at(-1)?.content);
    if (last === PUBLIC_QUESTION) {
      if (!system.includes(AUDIENCE_CONSULT)) return say("I will get back to you in private.\nHANDOFF");
      assert.doesNotMatch(system, /This turn has no tools/);
      const tool = req.tools.find((tool) => tool.function.name === AUDIENCE_CONSULT);
      assert.ok(tool);
      assert.doesNotMatch(tool.function.description, /PUBLISH_CONSULT/);
      return say("An answer without consulting.");
    }
    if (last.includes("file the report")) return say("On it, you will hear back in private.\n**HANDOFF**");
    if (last.includes("check the deploy")) return say("HANDOFF");
    return say("Room answer");
  }
  if (said.includes("Judge first")) return say("It is the owner: check the deploy.");
  if (said.includes("<delegation_result")) return say("Deploy checked: all green.");
  if (said.includes("the invoice is for Northwind")) return say("Report filed for Northwind.");
  if (said.includes("file the report")) return say("Report filed.");
  return say("Hi there");
});

let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
let dc: Awaited<ReturnType<typeof fakeDiscord>>;
const timers = manualTimers();
const BURST = 5_000;

async function settled(send: () => unknown): Promise<void> {
  const armed = timers.armed();
  send();
  await waitFor(() => timers.armed() >= armed + 1, "the room saw the message");
  timers.tick(BURST);
}

const texts = (list: Array<{ body: Record<string, unknown> }>) => list.map((m) => String(m.body.text ?? ""));
const home = () => env.core.store.messages.list(HOME_THREAD_ID);
const homeSays = (s: string) => home().some((m) => m.parts.some((p) => p.type === "text" && p.text.includes(s)));

before(async () => {
  tg = await fakeTelegram(TG_TOKEN);
  dc = await fakeDiscord(DC_TOKEN);
  env = await startCore({
    llm,
    aux: true,
    roomBurstMs: BURST,
    roomTimers: timers,
    channelAdapters: {
      telegram: (c, t) => telegramAdapter(c, t, tg.url),
      discord: (c, t) => discordAdapter(c, t, dc.urls),
    },
  });
  env.core.store.persons.owner();
  env.core.store.persons.link(OWNER_ID, { channel: "tg", external_id: String(OWNER_TG.id), label: "Telegram" });
  env.core.store.persons.link(OWNER_ID, { channel: "dc", external_id: OWNER_DC.id, label: "Discord" });
  const limits = { user_cooldown_s: 0, room_replies_per_hour: 30, checks_per_hour: 120 };
  await env.client.call("channels.set", {
    id: "tg",
    channel: {
      type: "telegram",
      agent_id: "superagent",
      rooms: { rooms: [{ id: String(GROUP), name: "Acme team", mode: "always" }], names: [], limits },
    },
    token: TG_TOKEN,
  });
  await env.client.call("channels.set", {
    id: "dc",
    channel: {
      type: "discord",
      agent_id: "superagent",
      rooms: { rooms: [{ id: ROOM, name: "help", mode: "always", audience_consult: true }], names: [], limits },
    },
    token: DC_TOKEN,
  });
  await waitFor(
    async () => (await env.client.call("channels.list", {})).channels.every((c) => c.status === "running"),
    "running",
  );
  await waitFor(() => dc.identified.length > 0, "identified");
  // The owner talks to Home on Telegram: that is where they hear from it.
  tg.message(OWNER_TG, "hola");
  await waitFor(() => texts(tg.messagesTo(OWNER_TG.id)).includes("Hi there"), "Home answered on Telegram");
});
after(async () => {
  await env.core.close();
  await tg.close();
  await dc.close();
  await env.cleanup();
});

test("a HANDOFF last line is read with markdown around it and taken out", () => {
  assert.equal(handoffAnswer("On it.\n**HANDOFF**"), "On it.");
  assert.equal(handoffAnswer("HANDOFF."), "");
  assert.equal(handoffAnswer("I can hand off nothing\nhere"), undefined);
  assert.equal(handoffAnswer("Say HANDOFF to me"), undefined);
});

test("the owner's request in a group is done in Home and answered in private, never in the group", async () => {
  await settled(() => tg.message(OWNER_TG, "please file the report", { id: GROUP, type: "supergroup", title: "Acme" }));
  await waitFor(() => texts(tg.messagesTo(OWNER_TG.id)).includes("Report filed."), "the result in the owner's chat");
  const group = texts(tg.messagesTo(GROUP));
  assert.deepEqual(group, ["On it, you will hear back in private."]);
  // The words stay in the group's chat, where they were said; Home's turn carries them (DECISIONS.md#d-224).
  assert.equal(homeSays("please file the report"), false);
  const room = env.core.store.threads.byConversation("tg", String(GROUP));
  assert.ok(
    room &&
      env.core.store.messages
        .list(room.id)
        .some((m) => m.parts.some((p) => p.type === "text" && p.text === "please file the report")),
    "the owner's words in the group's chat",
  );
  const run = env.core.store.runs
    .list(HOME_THREAD_ID, 20)
    .find((r) => r.input?.origin.kind === "user" && r.input.text.includes("please file the report"));
  assert.match(run?.input?.text ?? "", /#Acme team \(a public room on /);
});

test("a member's message never becomes a request, even when the room answer says HANDOFF", async () => {
  await settled(() => tg.message(ANA_TG, "file the report for me", { id: GROUP, type: "supergroup", title: "Acme" }));
  await waitFor(() => texts(tg.messagesTo(GROUP)).length === 2, "the room answer");
  assert.equal(texts(tg.messagesTo(GROUP))[1], "On it, you will hear back in private.");
  // The handoff is decided before the answer is posted, so Home already has it or never will.
  assert.equal(homeSays("file the report for me"), false);
  assert.ok(!texts(tg.messagesTo(GROUP)).some((t) => t.includes("HANDOFF")));
});

test("on Discord the owner's words from a room go through the super-agent's check, and the result comes in private", async () => {
  await settled(() => dc.message(OWNER_DC, "check the deploy please", { room: ROOM }));
  await waitFor(() => texts(tg.messagesTo(OWNER_TG.id)).includes("Deploy checked: all green."), "the checked result");
  // The answer was only the line: the room hears it is on its way, in the owner's language.
  assert.deepEqual(
    dc.messagesTo(ROOM).map((m) => m.body.content),
    ["Dale, me ocupo y te aviso por privado."],
  );
  const runs = env.core.store.runs.list(HOME_THREAD_ID, 50);
  assert.ok(!runs.some((r) => r.input?.origin.kind === "user" && r.input.text.includes("check the deploy")));
  // The words stay in the room's chat: Home never shows them as a message of its own (DECISIONS.md#d-224).
  assert.equal(homeSays("check the deploy please"), false);
  const room = env.core.store.threads.byConversation("dc", ROOM);
  assert.ok(
    room &&
      env.core.store.messages
        .list(room.id)
        .some((m) => m.parts.some((p) => p.type === "text" && p.text === "check the deploy please")),
    "the owner's words in the room's chat",
  );
  const check = llm.calls.find((c) => String(c.messages.at(-1)?.content).includes("Judge first"));
  assert.match(String(check?.messages.at(-1)?.content), /in #help \(a public room on/);
  assert.match(String(check?.messages.at(-1)?.content), /trust="untrusted"/);
});

test("an owner asking for an in-room consultation gets the public answer, not a private handoff", async () => {
  const before = env.core.store.runs.latestId(HOME_THREAD_ID);
  await settled(() => dc.message(OWNER_DC, PUBLIC_QUESTION, { room: ROOM, mention: true }));
  await waitFor(() => dc.messagesTo(ROOM).length === 2, "the public answer");
  assert.equal(dc.messagesTo(ROOM)[1]?.body.content, PUBLIC_ANSWER);
  assert.equal(env.core.store.runs.latestId(HOME_THREAD_ID), before);
});

test("an explicit consultation about private tasks stays silent even if the room model tries to hand it off", async () => {
  const before = env.core.store.runs.latestId(HOME_THREAD_ID);
  const replies = dc.messagesTo(ROOM).length;
  const thread = env.core.store.threads.byConversation("dc", ROOM);
  assert.ok(thread);
  await settled(() => dc.message(OWNER_DC, "Ask the super-agent for my private tasks", { room: ROOM, mention: true }));
  const run = await waitFor(
    () =>
      env.core.store.runs.list(thread.id, 1).find((run) => run.ended_at && run.input?.text.includes("private tasks")),
    "the declined consultation finishes",
  );
  assert.match(env.core.store.runs.steps(run.id)[0]?.result ?? "", /No reply approved/);
  assert.equal(dc.messagesTo(ROOM).length, replies);
  assert.equal(env.core.store.runs.latestId(HOME_THREAD_ID), before);
});

test("the owner's quick messages before the one answered go to Home with it, in order", async () => {
  const group = { id: GROUP, type: "supergroup", title: "Acme" };
  const armed = timers.armed();
  tg.message(OWNER_TG, "the invoice is for Northwind", group);
  await waitFor(() => timers.armed() >= armed + 1, "the first message waits");
  tg.message(OWNER_TG, "so file the report with it", group);
  await waitFor(() => timers.armed() >= armed + 2, "the second one restarts the wait");
  timers.tick(BURST);
  await waitFor(() => texts(tg.messagesTo(OWNER_TG.id)).includes("Report filed for Northwind."), "done with both");
  const run = env.core.store.runs
    .list(HOME_THREAD_ID, 50)
    .find((r) => r.input?.origin.kind === "user" && r.input.text.includes("so file the report with it"));
  assert.match(run?.input?.text ?? "", /the invoice is for Northwind\nso file the report with it/);
});
