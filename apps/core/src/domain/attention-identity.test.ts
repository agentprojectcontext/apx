// Who a contact is for a service, from their chat alone (DECISIONS.md#d-336).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AttentionChoice, ContactIdentity } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { setContactCode } from "./attention-grants.ts";
import { accountsFor, accountsOf, answering, identityOf, provenWriter, writerIn } from "./attention-identity.ts";
import { OWNER_ID } from "./persons.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const { store } = env.core;
  store.persons.owner();
  store.settings.write(
    "channels",
    (["whatsapp", "email", "telegram"] as const).map((type) => ({
      id: type,
      type,
      label: type,
      enabled: false,
      agent_id: "superagent",
      strangers: "ignore" as const,
      concurrency: "queue" as const,
      owner_thread: "home" as const,
    })),
  );
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

/** A contact's private chat on an account, written from `address`. */
function chat(channel: string, address: string, person?: string) {
  const { store } = env.core;
  const id = person ?? store.persons.create({ name: "Ana", role: "contact" }).id;
  store.persons.link(id, { channel, external_id: address, label: channel });
  const thread = store.threads.create({
    kind: "channel",
    title: "Ana",
    agent_ids: ["superagent"],
    channel: { id: channel, conversation: address, person_id: id },
  });
  return { person: id, writer: writerIn(store, thread.id) };
}
const as = (w: ReturnType<typeof chat>["writer"], from: Parameters<typeof identityOf>[2]) =>
  w && identityOf(env.core.store, w, from);

test("a phone comes only from an account that knows people by phone, and only as a real number", () => {
  const { writer } = chat("whatsapp", "5491150000000@s.whatsapp.net");
  assert.equal(as(writer, "phone"), "+5491150000000");
  assert.equal(as(writer, "phone_digits"), "5491150000000");
  assert.equal(as(writer, "email"), undefined);
  assert.equal(as(chat("whatsapp", "123456789012@lid").writer, "phone"), undefined, "a private id is no number");
  assert.equal(as(chat("telegram", "5491150000000").writer, "phone"), undefined, "a Telegram id is no number");
});

test("an address of theirs on another account does not speak for this chat", () => {
  const first = chat("whatsapp", "5491150000001@s.whatsapp.net");
  const { writer } = chat("telegram", "777", first.person);
  assert.equal(as(writer, "phone"), undefined);
  assert.equal(as(writer, "address"), "777");
});

test("a mail's sender can be made up; the owner's code is only what they wrote", () => {
  const { writer, person } = chat("email", "Ana@Example.com");
  assert.ok(writer);
  assert.equal(as(writer, "email"), "ana@example.com");
  assert.equal(provenWriter(writer), false);
  assert.equal(as(writer, "code"), undefined);
  setContactCode(env.core.store, person, "C-1");
  assert.equal(as(writer, "code"), "C-1");
  // Linked later, by whoever did it: the code was not written for that address.
  const later = chat("telegram", "666", person).writer;
  assert.equal(as(later, "code"), undefined);
  setContactCode(env.core.store, person, "C-1");
  assert.equal(as(later, "code"), "C-1");
});

test("the owner and chats of the app are nobody's", () => {
  assert.equal(chat("telegram", "1", OWNER_ID).writer, undefined);
  const own = env.core.store.threads.create({ kind: "loose", title: "x", agent_ids: ["superagent"] });
  assert.equal(writerIn(env.core.store, own.id), undefined);
});

test("the owner is told on which accounts a tool works alone, asks, or cannot tell who writes", () => {
  const { store } = env.core;
  const how = (choice: Partial<AttentionChoice>) =>
    Object.fromEntries(
      accountsFor(accountsOf(store, "superagent"), {
        data: "own",
        bind: [],
        fixed: {},
        open: [],
        mode: "alone",
        per_day: 5,
        ...choice,
      }).map((a) => [a.id, a.how]),
    );
  const by = (from: ContactIdentity) => ({ bind: [{ param: "client", from }] });
  assert.deepEqual(how(by("phone")), { whatsapp: "alone", email: "unknown", telegram: "unknown" });
  assert.deepEqual(how(by("code")), { whatsapp: "alone", email: "asks", telegram: "alone" });
  assert.deepEqual(how({ data: "public" }), { whatsapp: "alone", email: "alone", telegram: "alone" });
  assert.deepEqual(
    accountsFor(accountsOf(store, "nobody"), {
      ...by("code"),
      data: "own",
      fixed: {},
      open: [],
      mode: "ask",
      per_day: 1,
    }),
    [],
  );
  const { person } = chat("telegram", "42");
  const ana = store.persons.get(person);
  assert.ok(ana);
  assert.deepEqual(answering(store, ana), ["superagent"]);
});
