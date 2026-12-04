import assert from "node:assert/strict";
import { test } from "node:test";
import { nextOpening } from "../domain/hours.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";
import { discordAdapter } from "./discord.ts";
import { fakeDiscord } from "./fake-discord.test-support.ts";

const TOKEN = "MTIzNDU2.fake.discord-token";
const ROOM = "8002";
const ANA = { id: "222", name: "Ana" };
const BEN = { id: "333", name: "Ben" };
const WEEK = { days: [1, 2, 3, 4, 5], from: "09:00", to: "20:00" };

const reopenAt = (hours: typeof WEEK, at: string, zone: string) =>
  nextOpening(hours, new Date(at), zone)?.toISOString();

test("the next opening follows weekends, overnight windows and the DST gap", () => {
  assert.equal(reopenAt(WEEK, "2026-12-05T01:00:00Z", "America/Argentina/Buenos_Aires"), "2026-12-07T12:00:00.000Z");
  assert.equal(
    reopenAt({ days: [5], from: "20:00", to: "02:00" }, "2026-12-05T03:00:00Z", "UTC"),
    "2026-12-11T20:00:00.000Z",
  );
  assert.equal(
    reopenAt({ days: [0], from: "02:30", to: "04:00" }, "2026-03-08T06:59:00Z", "America/New_York"),
    "2026-03-08T07:00:00.000Z",
  );
  assert.equal(reopenAt({ days: [5], from: "20:00", to: "02:00" }, "2026-12-05T01:00:00Z", "UTC"), undefined);
});

test("real core and fake Discord: one notice, durable opt-in catch-up, no answer to resolved, deleted or inaccessible sources", async () => {
  const dc = await fakeDiscord(TOKEN);
  let at = new Date("2026-12-05T01:00:00Z");
  let output = "Here is the public answer.";
  const llm = scriptedLlm(() => say(output));
  const start = (home?: string) =>
    startCore({
      ...(home ? { home } : {}),
      llm,
      clock: () => at,
      channelAdapters: { discord: (c, t) => discordAdapter(c, t, dc.urls) },
    });
  let env = await start();
  const set = async (notice?: boolean, reopen?: boolean) =>
    env.client.call("channels.set", {
      id: "dc",
      token: TOKEN,
      channel: {
        type: "discord",
        agent_id: "superagent",
        rooms: {
          rooms: [{ id: ROOM, name: "help", mode: "always" }],
          names: ["helper"],
          limits: { user_cooldown_s: 0 },
        },
        hours: {
          ...WEEK,
          ...(notice !== undefined ? { discord_notice: notice } : {}),
          ...(reopen !== undefined ? { discord_reopen: reopen } : {}),
        },
      },
    });
  const running = () =>
    waitFor(
      async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running",
      "Discord running",
    );
  const state = (id: string) => env.core.store.channels.inbox.get("dc", id)?.state;
  const waitState = (id: string, expected: string) =>
    waitFor(() => state(id) === expected, `${id} settled as ${expected}`);
  const send = (text: string, mention = true) => dc.message(ANA, text, { room: ROOM, mention });
  try {
    env.core.store.settings.write("owner_profile", { about: "", timezone: "America/Argentina/Buenos_Aires" });
    await set();
    await running();
    await waitState(send("Old request with both off"), "done");
    assert.equal(dc.messagesTo(ROOM).length, 0);
    await set(true, true);
    await running();
    const first = send("A pending question");
    await waitState(first, "room_waiting");
    await waitFor(() => dc.messagesTo(ROOM).length === 1, "after-hours notice");
    const opening = Date.parse("2026-12-07T12:00:00Z") / 1000;
    assert.match(String(dc.messagesTo(ROOM)[0]?.body.content), new RegExp(`<t:${opening}:F>`));
    const other = send("Helper, another pending question", false);
    const resolved = send("Someone will answer this one");
    const deleted = send("I will delete this one");
    const denied = send("This source will be inaccessible");
    const broadcast = send("@here anyone up?", false);
    dc.message(BEN, "Solved!", { room: ROOM, replyTo: resolved });
    dc.history.delete(deleted);
    dc.failures.set(`GET /channels/${ROOM}/messages/${denied}`, [{ status: 403, body: {} }]);
    await Promise.all([other, resolved, deleted, denied].map((id) => waitState(id, "room_waiting")));
    await waitState(broadcast, "done");
    assert.equal(llm.calls.length, 0);
    assert.equal(dc.messagesTo(ROOM).length, 1);
    const home = env.home;
    await env.core.close();
    env = await start(home);
    await running();
    at = new Date("2026-12-07T12:00:00Z");
    env.core.scheduler.tick();
    await Promise.all([resolved, deleted, denied].map((id) => waitState(id, "done")));
    await waitFor(() => dc.messagesTo(ROOM).length === 3, "notice and two independent answers");
    const replies = dc.messagesTo(ROOM).slice(1);
    assert.deepEqual(
      replies.map((r) => r.body.message_reference),
      [first, other].map((id) => ({ message_id: id, fail_if_not_exists: true })),
    );
    assert.ok(replies.every((r) => JSON.stringify(r.body.allowed_mentions) === '{"parse":[]}'));
    assert.equal(llm.calls.length, 2);
    assert.ok(llm.calls.every((c) => String(c.messages[0]?.content).includes("public room of a Discord server")));
    env.core.scheduler.tick();
    assert.deepEqual(env.core.store.channels.inbox.roomWaiting(), []);
    // Notice-only never queues a turn. Reopen-only never posts an acknowledgement.
    at = new Date("2026-12-08T00:00:00Z");
    await set(true, false);
    await running();
    await waitState(send("Only notify"), "done");
    await waitFor(() => dc.messagesTo(ROOM).length === 4, "notice only");
    await set(false, true);
    await running();
    const stale = send("Will be answered elsewhere before sending");
    await waitState(stale, "room_waiting");
    assert.equal(dc.messagesTo(ROOM).length, 4);
    const read = `GET /channels/${ROOM}/messages?after=${stale}&limit=100`;
    // The first read admits the turn; the second read, at the delivery boundary, sees the change.
    dc.beforeReply.set(read, async () => {
      dc.beforeReply.set(read, async () => {
        dc.message(BEN, "Solved during the turn", { room: ROOM, replyTo: stale });
      });
    });
    at = new Date("2026-12-08T12:00:00Z");
    env.core.scheduler.tick();
    await waitFor(
      () =>
        env.core.store.channels.outbox
          .recent(20, "dc")
          .some((o) => o.error === "Discord room request no longer eligible"),
      "delivery checked the request again",
    );
    assert.equal(dc.messagesTo(ROOM).length, 4);
    assert.equal(llm.calls.length, 3);

    at = new Date("2026-12-09T00:00:00Z");
    output = "REACT 👍";
    const reaction = send("Do you agree?");
    await waitState(reaction, "room_waiting");
    at = new Date("2026-12-09T12:00:00Z");
    env.core.scheduler.tick();
    const roomThread = env.core.store.threads.byConversation("dc", ROOM);
    assert.ok(roomThread);
    await waitFor(
      () => env.core.store.runs.list(roomThread.id, 20).filter((r) => r.ended_at).length === 4,
      "deferred reaction turn finished",
    );
    assert.ok(!dc.sent.some((r) => r.route.includes("/reactions/")));
    assert.equal(dc.messagesTo(ROOM).length, 4);
    output = "Here is the public answer.";

    // Recheck local permission after Discord's channel lookup, just before the write.
    at = new Date("2026-12-10T00:00:00Z");
    const blocked = send("Permission will be revoked at delivery");
    await waitState(blocked, "room_waiting");
    dc.beforeReply.set(`GET /channels/${ROOM}`, async () => {
      const person = env.core.store.persons.create({ name: ANA.name, role: "blocked" });
      env.core.store.persons.link(person.id, { channel: "dc", external_id: ANA.id, label: "Discord" });
    });
    at = new Date("2026-12-10T12:00:00Z");
    env.core.scheduler.tick();
    await waitFor(
      () =>
        env.core.store.channels.outbox
          .recent(20, "dc")
          .filter((o) => o.error === "Discord room request no longer eligible").length === 2,
      "delivery rechecked local permission",
    );
    assert.equal(dc.messagesTo(ROOM).length, 4);
    assert.equal(llm.calls.length, 5);
  } finally {
    await env.core.close();
    await dc.close();
    await env.cleanup();
  }
});

test("Discord partial room replies never retry and attachments retain the strict original target", async () => {
  const dc = await fakeDiscord(TOKEN);
  const adapter = discordAdapter(
    {
      id: "dc",
      type: "discord",
      label: "Discord",
      enabled: true,
      agent_id: "superagent",
      strangers: "pair",
      concurrency: "steer",
      owner_thread: "home",
    },
    TOKEN,
    dc.urls,
  );
  const route = `POST /channels/${ROOM}/messages`;
  const file = { kind: "file" as const, data: Buffer.from("sample"), mime: "text/plain", name: "sample.txt" };
  const source = dc.message(ANA, "Please send a file", { room: ROOM });
  const body = { text: "Here it is", reply_to: source, room_hours: { source } };
  try {
    dc.beforeReply.set(route, async () => {
      dc.beforeReply.set(route, async () => {
        dc.failures.set(route, [{ status: 429, body: { retry_after: 1 } }]);
      });
    });
    await assert.rejects(adapter.send(ROOM, body, [file]), { kind: "uncertain" });
    assert.equal(dc.messagesTo(ROOM).length, 1);

    dc.beforeReply.set(route, async () => {
      dc.history.delete(source);
    });
    await assert.rejects(adapter.send(ROOM, { ...body, text: "" }, [file]), { kind: "fatal" });
    assert.equal(dc.messagesTo(ROOM).length, 1);
    const live = dc.message(ANA, "Please send it here instead", { room: ROOM });
    await adapter.send(ROOM, { text: "", reply_to: live, room_hours: { source: live } }, [file]);
    assert.deepEqual(dc.messagesTo(ROOM)[1]?.body.message_reference, { message_id: live, fail_if_not_exists: true });
  } finally {
    await adapter.stop();
    await dc.close();
  }
});
