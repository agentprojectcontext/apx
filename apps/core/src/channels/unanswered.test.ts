import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { resumeLimited } from "../engine/provider-limit.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { ProviderError } from "../providers/types.ts";
import { waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-unanswered";
const CONTACT = { id: 2002, name: "Tomas" };
const RESETS = "2026-03-02T14:30:00.000Z";

async function setup(t: TestContext) {
  const tg = await fakeTelegram(TOKEN);
  const model = { up: false, error: () => new ProviderError("quota", "fake: HTTP 429: usage_limit_reached", RESETS) };
  const llm = scriptedLlm(() => {
    if (!model.up) throw model.error();
    return say("Yes, Thursday at ten.");
  });
  const env = await startCore({
    llm,
    clock: () => new Date("2026-03-02T10:00:00Z"),
    channelAdapters: { telegram: (c, token) => telegramAdapter(c, token, tg.url) },
  });
  t.after(async () => {
    await env.core.close();
    await tg.close();
    await env.cleanup();
  });
  const { store } = env.core;
  store.settings.set("owner_language", "es");
  store.settings.write("owner_profile", { ...store.settings.read("owner_profile"), timezone: "UTC" });
  const person = store.persons.create({ name: CONTACT.name, role: "contact" });
  store.persons.link(person.id, { channel: "tg", external_id: String(CONTACT.id) });
  await env.client.call("channels.set", {
    id: "tg",
    channel: { type: "telegram", agent_id: "superagent", owner_thread: "own" },
    token: TOKEN,
  });
  const chat = () => store.threads.byConversation("tg", String(CONTACT.id))?.id ?? "";
  const failed = (n: number) => () =>
    Boolean(chat()) && store.runs.list(chat()).filter((r) => r.state === "failed").length === n;
  const texts = () =>
    tg.sent
      .filter((s) => s.method === "sendMessage" && String(s.body.chat_id) === String(CONTACT.id))
      .map((s) => String(s.body.text));
  const notices = () =>
    store.notifications
      .list({ unreadOnly: true, limit: 50 })
      .filter((n) => n.kind === "channel" && n.level === "error");
  /** Writes and waits until that answer has failed and been told. */
  const write = async (text: string, nth: number) => {
    tg.message(CONTACT, text);
    await waitFor(failed(nth), `failure ${nth}`, { ms: 8000 });
    await waitFor(() => notices().length > 0, "the notice", { ms: 8000 });
  };
  return { ...env, store, tg, llm, model, person, chat, texts, notices, write };
}

test("answers that fail leave one notice per person, in the owner's language, on their chat", async (t) => {
  const env = await setup(t);
  await env.write("Do you have Thursday?", 1);
  const [first] = env.notices();
  await env.write("Hello?", 2);
  await env.write("Still waiting", 3);
  const told = env.notices();
  assert.equal(told.length, 1, "three messages, one notice");
  assert.equal(told[0]?.id, first?.id);
  assert.equal(told[0]?.created_at, first?.created_at, "it changes in place: no device sounds again");
  assert.equal(told[0]?.thread_id, env.chat());
  assert.match(
    told[0]?.body ?? "",
    /^No pude responderle a Tomas\. Frenado por el límite de uso .* a las (2026-03-02 )?14:30\.$/,
  );
});

test("an unknown failure is told without the raw error", async (t) => {
  const env = await setup(t);
  env.model.error = () => new Error("weird thing in module x") as ProviderError;
  await env.write("Do you have Thursday?", 1);
  assert.equal(env.notices()[0]?.body, "No pude responderle a Tomas.");
});

test("nothing goes out until the owner asks to try again; the answer then reaches them and the notice leaves", async (t) => {
  const env = await setup(t);
  await env.write("Do you have Thursday?", 1);
  await waitFor(() => env.texts().length === 1, "the apology", { ms: 8000 });

  // Tried again while the model is still stopped: they hear nothing more.
  await env.client.call("channels.answer_again", { thread: env.chat() });
  await waitFor(
    () => env.store.runs.list(env.chat()).filter((r) => r.state === "failed").length === 2,
    "failed again",
    {
      ms: 8000,
    },
  );
  env.model.up = true;
  await env.client.call("channels.answer_again", { thread: env.chat() });
  await waitFor(() => env.texts().length >= 2, "the answer", { ms: 8000 });
  assert.equal(env.texts().length, 2, "one apology, one answer");
  assert.match(env.texts()[1] ?? "", /Thursday at ten/);
  await waitFor(() => env.notices().length === 0, "the notice resolved", { ms: 8000 });
  await assert.rejects(env.client.call("channels.answer_again", { thread: env.chat() }), /nothing/i);
});

test("the owner answering themselves settles it: the notice leaves and the agent does not answer on top later", async (t) => {
  const env = await setup(t);
  await env.write("Do you have Thursday?", 1);
  await env.client.call("channels.send", { thread: env.chat(), text: "Yes, at ten." });
  assert.equal(env.notices().length, 0);
  const admitted: string[] = [];
  const at = new Date(Date.parse(env.store.runs.list(env.chat())[0]?.ended_at ?? "") + 5 * 3600_000);
  resumeLimited(env.store, ((a: { thread_id: string }) => admitted.push(a.thread_id)) as never, at);
  assert.deepEqual(admitted, []);
  await assert.rejects(env.client.call("channels.answer_again", { thread: env.chat() }), /nothing/i);
});

test("an agent writing to them for the owner settles it too", async (t) => {
  const env = await setup(t);
  await env.write("Do you have Thursday?", 1);
  await env.client.call("channels.message", { person: env.person.id, text: "Yes, at ten." });
  assert.equal(env.notices().length, 0);
  // Written by an agent, as its own message tool does.
  await env.write("And Friday?", 2);
  env.store.messages.add({
    thread_id: env.chat(),
    author: { kind: "agent", id: "superagent" },
    parts: [{ type: "text", text: "Friday too." }],
  });
  await waitFor(() => env.notices().length === 0, "the notice resolved", { ms: 8000 });
  const admitted: string[] = [];
  const at = new Date(Date.parse(env.store.runs.list(env.chat())[0]?.ended_at ?? "") + 5 * 3600_000);
  resumeLimited(env.store, ((a: { thread_id: string }) => admitted.push(a.thread_id)) as never, at);
  assert.deepEqual(admitted, []);
});

test("trying again is refused for someone blocked, and where only the owner is answered now", async (t) => {
  const env = await setup(t);
  await env.write("Do you have Thursday?", 1);
  await env.client.call("channels.set", {
    id: "tg",
    channel: { type: "telegram", agent_id: "superagent", owner_thread: "own", owner_only: true },
  });
  await assert.rejects(env.client.call("channels.answer_again", { thread: env.chat() }), /only/i);
  assert.equal(env.store.runs.list(env.chat()).length, 1);
});
