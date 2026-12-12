import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ApxClient, ApxError } from "@apx/protocol/client";
import { fakeTelegram } from "../channels/fake-telegram.test-support.ts";
import { telegramAdapter } from "../channels/telegram.ts";
import { waitFor } from "../testkit/platform.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const TOKEN = "123456:TEST-token";
const OWNER_CHAT = 1001;

const llm = scriptedLlm((_req, { said }) => {
  if (said.includes("check the invoices")) return say("Two new invoices from Northwind.");
  if (said.includes("anything new?")) return say("**SKIP**");
  if (said.includes("break now")) throw new Error("quota exceeded");
  if (said.includes("offline now")) throw new Error("acme/model-1: fetch failed (ENOTFOUND)");
  return say("ok");
});

// The scheduler's clock: tests move it forward to make routines due.
let clock = new Date(2026, 9, 5, 7, 0);
let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;

const runsOf = async (routine: string) => (await env.client.call("routines.runs", { routine })).runs;
const ended = (routine: string, n: number) =>
  waitFor(async () => {
    const runs = await runsOf(routine);
    return runs.length === n && runs.every((r) => r.delivered !== undefined);
  }, `${n} runs ended`);

before(async () => {
  tg = await fakeTelegram(TOKEN);
  env = await startCore({
    llm,
    clock: () => clock,
    channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) },
  });
  await env.client.call("channels.set", {
    id: "tg",
    channel: { type: "telegram", agent_id: "superagent" },
    token: TOKEN,
  });
  const owner = env.core.store.persons.owner();
  env.core.store.persons.link(owner.id, { channel: "tg", external_id: String(OWNER_CHAT) });
  await waitFor(async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running", "running");
});
after(async () => {
  await env.core.close();
  await tg.close();
  await env.cleanup();
});

test("a daily routine runs at its time once, in its own chat, and the owner hears the answer", async () => {
  const r = await env.client.call("routines.set", {
    name: "Invoices",
    agent: "superagent",
    schedule: { kind: "cron", cron: "30 8 * * 1-5" },
    prompt: "check the invoices",
  });
  assert.equal(r.next_run_at, new Date(2026, 9, 5, 8, 30).toISOString());

  env.core.scheduler.tick();
  assert.equal((await runsOf(r.id)).length, 0, "not due yet");

  clock = new Date(2026, 9, 5, 8, 31);
  env.core.scheduler.tick();
  env.core.scheduler.tick();
  await ended(r.id, 1);
  const [run] = await runsOf(r.id);
  assert.equal(run?.delivered, true);
  const { thread } = await env.client.call("threads.get", { thread: run?.thread_id ?? "" });
  assert.equal(thread.kind, "routine");
  assert.equal(thread.routine_id, r.id, "a routine run exposes its stable identity on get");
  const listed = await env.client.call("threads.list", {});
  assert.equal(listed.threads.find((th) => th.id === thread.id)?.routine_id, r.id, "list preserves the same identity");
  assert.equal(thread.archived, undefined, "a run that told something stays in the lists");
  const input = String(llm.calls.at(-1)?.messages.at(-1)?.content);
  assert.match(input, /routine "Invoices" the owner scheduled/);
  await waitFor(() => tg.messagesTo(OWNER_CHAT).some((m) => /Two new invoices/.test(String(m.body.text))), "delivered");

  const again = await env.client.call("routines.list", {});
  assert.equal(again.routines[0]?.next_run_at, new Date(2026, 9, 6, 8, 30).toISOString(), "next is tomorrow");
});

test("nothing to say: the run is kept but the owner is not bothered", async () => {
  const r = await env.client.call("routines.set", {
    name: "Inbox",
    agent: "superagent",
    schedule: { kind: "every", minutes: 30 },
    prompt: "anything new?",
  });
  const before = tg.messagesTo(OWNER_CHAT).length;
  clock = new Date(clock.getTime() + 31 * 60_000);
  env.core.scheduler.tick();
  await ended(r.id, 1);
  const [quiet] = await runsOf(r.id);
  assert.equal(quiet?.delivered, false);
  await new Promise((res) => setTimeout(res, 150));
  assert.equal(tg.messagesTo(OWNER_CHAT).length - before, 0);
  // Reached from its routine, but out of the chat list and its unread count.
  const { thread } = await env.client.call("threads.get", { thread: quiet?.thread_id ?? "" });
  assert.equal(thread.archived, true);
  assert.equal(thread.unread, 0);
  const { threads } = await env.client.call("threads.list", { include_archived: true });
  assert.ok(!threads.some((t) => t.id === quiet?.thread_id), "a quiet run is not listed");
});

test("run now, a failed run is reported, and bad schedules are refused", async () => {
  const r = await env.client.call("routines.set", {
    name: "Breaker",
    agent: "superagent",
    schedule: { kind: "manual" },
    prompt: "break now",
  });
  assert.equal(r.next_run_at, undefined);
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 1);
  assert.equal((await runsOf(r.id))[0]?.state, "failed");
  assert.equal((await runsOf(r.id))[0]?.failure, "limit");
  await waitFor(() => tg.messagesTo(OWNER_CHAT).some((m) => /Breaker/.test(String(m.body.text))), "failure told");

  await assert.rejects(
    env.client.call("routines.set", {
      name: "x",
      agent: "superagent",
      schedule: { kind: "cron", cron: "99 * * * *" },
      prompt: "p",
    }),
    (e: unknown) => e instanceof ApxError && /outside/.test(e.message),
  );
  await assert.rejects(
    env.client.call("routines.set", {
      name: "x",
      agent: "superagent",
      schedule: { kind: "once", at: new Date(2020, 0, 1).toISOString() },
      prompt: "p",
    }),
    (e: unknown) => e instanceof ApxError && /passed/.test(e.message),
  );
});

test("a failed run says why as a kind, and its chat says it in plain words with the raw reason as detail", async () => {
  const r = await env.client.call("routines.set", {
    name: "Offline",
    agent: "superagent",
    schedule: { kind: "manual" },
    prompt: "offline now",
  });
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 1);
  const [run] = await runsOf(r.id);
  assert.equal(run?.state, "failed");
  assert.equal(run?.failure, "network");
  const { messages } = await env.client.call("threads.get", { thread: run?.thread_id ?? "" });
  const notice = messages.flatMap((m) => m.parts).find((p) => p.type === "notice" && p.code === "run.failed");
  assert.ok(notice?.type === "notice");
  assert.equal(notice.vars?.variant, "network");
  assert.match(notice.detail ?? "", /ENOTFOUND/);
});

test("a new routine keeps an imminent slot; a running one is not started again; run now conflicts", async () => {
  clock = new Date(2026, 9, 7, 8, 57);
  const r = await env.client.call("routines.set", {
    name: "Soon",
    agent: "superagent",
    schedule: { kind: "cron", cron: "0 9 * * *" },
    prompt: "anything new?",
  });
  assert.equal(r.next_run_at, new Date(2026, 9, 7, 9, 0).toISOString(), "today at 09:00, not tomorrow");
  // A run still going (it waits for the owner) keeps the routine even when its lease is over.
  const run = await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 1);
  const rec = env.core.store.runs.get(run.run_id);
  if (rec) env.core.store.runs.setState(rec, "input-required");
  await assert.rejects(
    env.client.call("routines.run", { routine: r.id }),
    (e: unknown) => e instanceof ApxError && /running already/.test(e.message),
  );
  clock = new Date(2026, 9, 7, 11, 0);
  env.core.scheduler.tick();
  assert.equal((await runsOf(r.id)).length, 1);
});

test("each run says which version of the instructions it ran: a change starts the next one", async () => {
  const draft = { name: "Versions", agent: "superagent", schedule: { kind: "manual" as const } };
  const r = await env.client.call("routines.set", { ...draft, prompt: "first words" });
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 1);
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 2);
  await env.client.call("routines.set", { ...draft, id: r.id, prompt: "second words" });
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 3);
  const versions = (await runsOf(r.id)).map((run) => run.prompt_version);
  assert.deepEqual(versions, [2, 1, 1], "newest first: the changed instructions are v2");
});

test("an agent cannot touch routines, notices or read marks", async () => {
  const agent = new ApxClient({ url: env.core.url, actor: "agent" });
  for (const call of [
    () => agent.call("routines.list", {}),
    () => agent.call("notifications.read", {}),
    () => agent.call("threads.read", { thread: "home" }),
  ])
    await assert.rejects(call(), (e: unknown) => e instanceof ApxError && /reserved to the owner/.test(e.message));
});

const enabledOf = async (id: string) => (await env.client.call("routines.list", {})).routines.find((r) => r.id === id);

test("a once routine that ran is turned off, not left on with no next time", async () => {
  clock = new Date(2026, 9, 8, 7, 0);
  const r = await env.client.call("routines.set", {
    name: "Once",
    agent: "superagent",
    schedule: { kind: "once", at: new Date(2026, 9, 8, 7, 10).toISOString() },
    prompt: "anything new?",
  });
  assert.equal((await enabledOf(r.id))?.enabled, true);
  clock = new Date(2026, 9, 8, 7, 11);
  env.core.scheduler.tick();
  await ended(r.id, 1);
  const done = await enabledOf(r.id);
  assert.equal(done?.enabled, false);
  assert.equal(done?.next_run_at, undefined);
});

test("a routine past its until is turned off without a run, a chat or a model call", async () => {
  clock = new Date(2026, 9, 9, 7, 0);
  const r = await env.client.call("routines.set", {
    name: "Watch",
    agent: "superagent",
    schedule: { kind: "every", minutes: 30, until: new Date(2026, 9, 9, 9, 0).toISOString() },
    prompt: "watch the river",
  });
  clock = new Date(2026, 9, 9, 10, 0);
  env.core.scheduler.tick();
  assert.equal((await runsOf(r.id)).length, 0);
  assert.ok(!llm.calls.some((c) => String(c.messages.at(-1)?.content).includes("watch the river")), "no model call");
  const { threads } = await env.client.call("threads.list", { include_archived: true });
  assert.ok(!threads.some((t) => t.title.startsWith("Watch")), "no chat");
  assert.equal((await enabledOf(r.id))?.enabled, false);
  assert.equal((await enabledOf(r.id))?.next_run_at, undefined);
});

test("max_runs turns a routine off when its last run starts, and a later tick starts nothing", async () => {
  clock = new Date(2026, 9, 10, 7, 0);
  const r = await env.client.call("routines.set", {
    name: "Twice",
    agent: "superagent",
    schedule: { kind: "every", minutes: 5, max_runs: 2 },
    prompt: "anything new?",
  });
  for (let n = 1; n <= 2; n++) {
    clock = new Date(clock.getTime() + 10 * 60_000);
    env.core.scheduler.tick();
    await ended(r.id, n);
  }
  assert.equal((await enabledOf(r.id))?.enabled, false);
  clock = new Date(clock.getTime() + 60 * 60_000);
  env.core.scheduler.tick();
  assert.equal((await runsOf(r.id)).length, 2);
});

test("run now counts toward max_runs and is never blocked by it", async () => {
  clock = new Date(2026, 9, 11, 7, 0);
  const r = await env.client.call("routines.set", {
    name: "Counted",
    agent: "superagent",
    schedule: { kind: "cron", cron: "0 9 * * *", max_runs: 1 },
    prompt: "anything new?",
  });
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 1);
  assert.equal((await enabledOf(r.id))?.enabled, false, "turned off when the run ended");
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 2);
});

test("saving an enabled routine whose end has passed or whose runs are used up is refused", async () => {
  clock = new Date(2026, 9, 12, 7, 0);
  const draft = { name: "Spent", agent: "superagent", prompt: "anything new?" };
  await assert.rejects(
    env.client.call("routines.set", {
      ...draft,
      schedule: { kind: "every", minutes: 30, until: new Date(2026, 9, 12, 6, 0).toISOString() },
    }),
    (e: unknown) => e instanceof ApxError && /end date has passed/.test(e.message),
  );
  await assert.rejects(
    env.client.call("routines.set", {
      ...draft,
      schedule: { kind: "every", minutes: 30, until: new Date(2026, 9, 12, 7, 10).toISOString() },
    }),
    (e: unknown) => e instanceof ApxError && /before its next run/.test(e.message),
  );
  const r = await env.client.call("routines.set", { ...draft, schedule: { kind: "every", minutes: 30, max_runs: 1 } });
  await env.client.call("routines.run", { routine: r.id });
  await ended(r.id, 1);
  await assert.rejects(
    env.client.call("routines.set", { ...draft, id: r.id, schedule: { kind: "every", minutes: 30, max_runs: 1 } }),
    (e: unknown) => e instanceof ApxError && /already ran/.test(e.message),
  );
});
