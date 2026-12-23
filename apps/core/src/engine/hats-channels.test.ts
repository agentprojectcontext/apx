// The agent a contact, a room or an outside app was given goes on answering them as itself once its project works with
// one agent; the owner's own chat there goes to that one, with its hat on (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { fakeTelegram } from "../channels/fake-telegram.test-support.ts";
import { telegramAdapter } from "../channels/telegram.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { waitFor } from "../testkit/platform.ts";
import { asCall, hatsProject } from "./hats.test-support.ts";

const TOKEN = "123456:TEST-hats-channels";
const OWNER = { id: 9000, name: "Owner", username: "owner" };
const ANA = { id: 9001, name: "Ana", username: "ana" };
const BEA = { id: 9002, name: "Bea", username: "bea" };
let h: Awaited<ReturnType<typeof hatsProject>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;

const chatOf = (who: { id: number }) => h.store.threads.byConversation("tg", String(who.id));
async function says(who: typeof ANA, text: string) {
  const sent = tg.messagesTo(who.id).length;
  tg.message(who, text);
  await waitFor(() => tg.messagesTo(who.id).length > sent, `${who.name} answered`);
  const chat = chatOf(who) ?? assert.fail("no chat");
  await h.env.settle(chat.id);
  return { chat, agent: h.store.runs.list(chat.id, 1)[0]?.agent_id, hat: h.store.threads.context(chat.id).hat };
}
const account = (more: object = {}) =>
  h.call("channels.set", {
    id: "tg",
    token: TOKEN,
    channel: { type: "telegram", agent_id: h.writer, strangers: "answer", concurrency: "queue", ...more },
  });

before(async () => {
  tg = await fakeTelegram(TOKEN);
  h = await hatsProject({ channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) } });
  h.store.persons.owner();
  h.store.persons.link(OWNER_ID, { channel: "tg", external_id: String(OWNER.id) });
  await account();
  await waitFor(async () => (await h.call("channels.list", {})).channels[0]?.status === "running", "running");
});
after(async () => {
  await h.close();
  await tg.close();
});

test("an account's agent goes on with the people it answers, and the owner there gets the one agent with its hat", async () => {
  const note = (agent: string, text: string) =>
    h.store.memories.add({ scope: "agent", project_id: h.project, agent_id: agent, text, source: "agent" });
  assert.equal((await says(ANA, "Hello")).agent, h.writer);
  assert.equal((await says(OWNER, "Hello")).agent, h.writer);
  const ana = h.store.persons.byAddress("tg", String(ANA.id))?.id ?? assert.fail("no Ana");
  await h.call("contacts.set", { id: ana, name: "Ana", agent_id: h.writer, perms: { notes: true } });
  note(h.writer, "Delivery takes three days");
  note(h.reviewer, "Delivery is often late, the owner is upset");
  const seen = await h.call("projects.hats_preview", { project: h.project });
  assert.deepEqual(seen.blockers, []);
  assert.equal(seen.chats_read_only, 0, "what it answers is not kept only to read");
  await h.apply();

  const again = await says(ANA, "Anybody there?");
  assert.deepEqual([again.agent, again.hat], [h.writer, undefined]);
  const first = await says(BEA, "Hi, I am new");
  assert.deepEqual([first.agent, first.hat, first.chat.project_id], [h.writer, undefined, h.project]);
  const own = await says(OWNER, "What is pending?");
  assert.deepEqual([own.agent, own.hat], [h.lead, h.writer]);

  // What another agent had learned is the project's now, and still reaches nobody outside.
  await says(ANA, asCall("search_owner_notes", { query: "delivery" }));
  const told = JSON.stringify(tg.messagesTo(ANA.id).at(-1));
  assert.match(told, /three days/);
  assert.doesNotMatch(told, /upset/);
});

test("the account's other settings are saved with its agent as it is, and it is given to no other hat", async () => {
  await account({ concurrency: "steer" });
  assert.equal((await says(ANA, "Still there?")).agent, h.writer);
  await assert.rejects(account({ contacts_agent_id: h.reviewer }), /agent .*reviewer/);
  // Answering only the owner, it still answers the person it was given.
  await account({ owner_only: true });
  assert.equal((await says(ANA, "And now?")).agent, h.writer);
  await account({ owner_only: false });
});

test("a new chat with the owner there opens with the one agent, and giving the account to it moves everyone", async () => {
  const old = chatOf(OWNER) ?? assert.fail("no chat");
  h.db.prepare("UPDATE threads SET channel = NULL WHERE id = ?").run(old.id);
  const made = await says(OWNER, "A new one");
  assert.notEqual(made.chat.id, old.id);
  assert.deepEqual([made.agent, made.hat], [h.lead, h.writer]);
  await account({ agent_id: h.lead });
  assert.equal((await says(BEA, "Who is this?")).agent, h.lead);
  assert.equal((await says(ANA, "And you?")).agent, h.writer, "she has an agent of her own");
});

test("an outside app goes on with the agent it asks for", async () => {
  const { token } = await h.call("clients.create", { name: "Acme app", scopes: ["chat"] });
  const app = new ApxClient({ url: h.env.core.url, clientToken: token });
  const { id } = await app.call("threads.create", { kind: "loose", agent_id: h.writer });
  await app.call("threads.send", { thread: id, text: "Hello" });
  await h.env.settle(id);
  assert.equal(h.store.runs.list(id, 1)[0]?.agent_id, h.writer);
  assert.equal(h.store.threads.context(id).hat, undefined);
});

test("undone, everyone is where they were", async () => {
  await h.call("projects.hats_restore", { project: h.project });
  assert.equal((await says(ANA, "Hello again")).agent, h.writer);
  assert.equal((await says(BEA, "Hello again")).agent, h.lead, "the account stays with whoever the owner gave it to");
});
