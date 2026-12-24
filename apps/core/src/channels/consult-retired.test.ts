import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { retireConsult } from "./consult-retired.ts";

const account = (id: string, more: object = {}) => ({
  id,
  type: "telegram",
  label: `Acme ${id}`,
  enabled: true,
  agent_id: "superagent",
  strangers: "answer",
  concurrency: "queue",
  owner_thread: "home",
  ...more,
});

test("an account that could ask the super-agent takes requests instead, and one notice names what changed", () => {
  const home = tempDir("apx-consult-");
  const db = openDb(home.path);
  try {
    const store = createStore(db, createBus());
    store.settings.set("owner_language", "es");
    const room = (consult?: boolean) => ({
      rooms: [
        { id: "-1", name: "help", mode: "mention", ...(consult === undefined ? {} : { audience_consult: consult }) },
      ],
    });
    store.settings.set(
      "channels",
      JSON.stringify([
        account("on", { audience_consult: true, contacts: { notes: true } }),
        account("refused", { audience_consult: true, contacts: { requests: false } }),
        account("room", { rooms: room(true) }),
        account("person"),
        account("blocked", { audience_consult: false, rooms: room(true) }),
        account("paused", { audience_consult: true, enabled: false }),
        account("never", { rooms: room() }),
        account("mail", { type: "email" }),
        account("takes", { contacts: { requests: true } }),
      ]),
    );
    const person = (name: string, perms: object, ...on: string[]) => {
      const p = store.persons.create({ name, role: "contact" });
      for (const channel of on.length ? on : ["person"])
        store.persons.link(p.id, { channel, external_id: name, label: name });
      db.prepare("UPDATE persons SET perms = ? WHERE id = ?").run(JSON.stringify(perms), p.id);
      return () => store.persons.get(p.id)?.perms;
    };
    const kim = person("Kim", { audience_consult: true, notes: true });
    const lee = person("Lee", { audience_consult: true, requests: false });
    const max = person("Max", { audience_consult: false });
    const noThere = person("Noa", { audience_consult: true }, "refused");
    const noHere = person("Pat", { audience_consult: false }, "on");
    // What is set for a person holds on every account they write on: one account's answer never decides the others.
    const wider = person("Sol", { audience_consult: true }, "on", "mail");
    const plain = person("Uma", { audience_consult: true }, "person", "never");
    const shut = person("Max B", { audience_consult: true }, "blocked");
    const partly = person("Leo", { audience_consult: false }, "on", "never");
    const both = person("Teo", { audience_consult: false }, "on", "takes");

    retireConsult(store, db);

    const raw = store.settings.get("channels") ?? "";
    assert.doesNotMatch(raw, /audience_consult/);
    const contacts = Object.fromEntries(store.settings.read("channels").map((c) => [c.id, c.contacts]));
    assert.deepEqual(contacts.on, { notes: true, requests: true });
    assert.deepEqual(contacts.refused, { requests: false }, "the owner's own no stays");
    assert.equal(contacts.room, undefined);
    assert.equal(contacts.never, undefined);
    assert.deepEqual([kim(), lee(), max()], [{ notes: true, requests: true }, { requests: false }, {}]);
    assert.deepEqual(noThere(), {}, "nobody gets what the owner refused to their whole account");
    assert.deepEqual(
      [wider(), both(), shut(), plain(), partly()],
      [{}, {}, {}, { requests: true }, { requests: false }],
    );
    assert.deepEqual(noHere(), { requests: false }, "who was refused the consult gets nothing new");

    const told = () => store.notifications.list({ unreadOnly: true, limit: 10 });
    assert.equal(told().length, 1);
    assert.match(told()[0]?.body ?? "", /^Acme on, Acme refused, Acme room, Acme person y Acme never: /);
    assert.match(told()[0]?.body ?? "", /te llega como pedido/);

    // Another start finds nothing left to change or tell.
    store.notifications.resolve("channel", "consult-retired");
    retireConsult(store, db);
    assert.equal(told().length, 0);
    assert.equal(store.settings.get("channels"), raw);
  } finally {
    db.close();
    home.remove();
  }
});

test("where it was never allowed, nothing changes and nothing is told", () => {
  const home = tempDir("apx-consult-");
  const db = openDb(home.path);
  try {
    const store = createStore(db, createBus());
    const saved = JSON.stringify([account("tg"), account("off", { audience_consult: false })]);
    store.settings.set("channels", saved);
    retireConsult(store, db);
    assert.deepEqual(store.notifications.list({ unreadOnly: true, limit: 10 }), []);
    assert.deepEqual(
      store.settings.read("channels").map((c) => c.contacts),
      [undefined, undefined],
    );
  } finally {
    db.close();
    home.remove();
  }
});
