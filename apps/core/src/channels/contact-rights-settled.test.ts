import assert from "node:assert/strict";
import { test } from "node:test";
import { type AppointmentMode, contactRightsOf, type PersonPerms } from "@apx/protocol";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { repeated, settleContactRights } from "./contact-rights-settled.ts";

const HOURS = { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" };
const account = (id: string, contacts?: PersonPerms, more: object = {}) => ({
  id,
  type: "telegram" as const,
  label: `Acme ${id}`,
  enabled: true,
  agent_id: "superagent",
  strangers: "answer" as const,
  concurrency: "queue" as const,
  owner_thread: "home" as const,
  ...(contacts ? { contacts } : {}),
  ...more,
});

function store() {
  const home = tempDir("apx-rights-");
  const db = openDb(home.path);
  return {
    store: createStore(db, createBus()),
    done: () => {
      db.close();
      void home.remove();
    },
  };
}

/** Every combination of a yes, a no and nothing said, for the person and for each of two accounts. */
const said = [undefined, true, false] as const;
const booked = [undefined, "off", "note", "book"] as const;

test("whatever was set, nobody may do more nor less than before", () => {
  const s = store();
  try {
    const grants = (["requests", "notes", "any_hour"] as const).flatMap((k) =>
      said.map((v) => (v === undefined ? {} : { [k]: v })),
    );
    const appts = booked.map((appointments: AppointmentMode | undefined) => (appointments ? { appointments } : {}));
    const sets: PersonPerms[] = [...grants, ...appts, { requests: true, notes: false, appointments: "note" }];
    s.store.settings.write(
      "channels",
      sets.map((c, i) => account(`a${i}`, c, i % 2 ? { hours: HOURS } : {})),
    );
    const people = sets.flatMap((perms) =>
      sets.map((_, i) => {
        const p = s.store.persons.create({ name: "Ana", role: "contact" });
        const on = [`a${i}`, `a${(i + 1) % sets.length}`];
        for (const channel of on) s.store.persons.link(p.id, { channel, external_id: p.id, label: p.id });
        s.store.persons.update(p.id, { perms });
        return { id: p.id, on };
      }),
    );
    const rights = () =>
      people.flatMap((p) =>
        p.on.map((id) => {
          const cfg = s.store.settings.read("channels").find((c) => c.id === id);
          const r = contactRightsOf(s.store.persons.get(p.id)?.perms, cfg?.contacts);
          // With no hours there is nothing to be outside of.
          return { ...r, any_hour: cfg?.hours ? r.any_hour : true };
        }),
      );
    const before = rights();
    settleContactRights(s.store);
    assert.deepEqual(rights(), before);
    assert.ok(before.some((r) => r.requests) && before.some((r) => !r.requests));
  } finally {
    s.done();
  }
});

test("a yes the account already gives goes with the account, and a no of their own stays", () => {
  const s = store();
  try {
    s.store.settings.write("channels", [
      account("shop", { notes: true, requests: true, appointments: "book", any_hour: true }),
      account("quiet"),
    ]);
    const person = (perms: PersonPerms, ...on: string[]) => {
      const p = s.store.persons.create({ name: "Leo", role: "contact" });
      for (const channel of on) s.store.persons.link(p.id, { channel, external_id: p.id, label: p.id });
      s.store.persons.update(p.id, { perms });
      return () => s.store.persons.get(p.id)?.perms;
    };
    const same = person({ notes: true, appointments: "book", project_reading: false }, "shop");
    const no = person({ notes: false, requests: false, appointments: "off" }, "shop");
    const both = person({ notes: true }, "shop", "quiet");
    const alone = person({ notes: true });
    settleContactRights(s.store);
    assert.deepEqual(same(), { project_reading: false });
    assert.deepEqual(no(), { notes: false, requests: false, appointments: "off" });
    assert.deepEqual(both(), { notes: true }, "the other account does not give it");
    assert.deepEqual(alone(), { notes: true }, "with no account to give it, it is still theirs");
    const shop = s.store.settings.read("channels").find((c) => c.id === "shop");
    assert.deepEqual(shop?.contacts, { notes: true, requests: true, appointments: "book" });

    // Taken from the account, it is taken from them; and what the owner sets after that is not touched again.
    s.store.settings.write("channels", [account("shop"), account("quiet")]);
    assert.equal(contactRightsOf(same(), undefined).notes, false);
    s.store.settings.write("channels", [account("shop", { any_hour: true })]);
    settleContactRights(s.store);
    assert.deepEqual(s.store.settings.read("channels")[0]?.contacts, { any_hour: true });
  } finally {
    s.done();
  }
});

test("a mode of booking that differs is never folded into the account's", () => {
  assert.deepEqual(repeated({ appointments: "note" }, [{ appointments: "book" }]), []);
  assert.deepEqual(repeated({ appointments: "book" }, [{ appointments: "note" }]), []);
  // Dropped, it would become a booking the day the account books.
  assert.deepEqual(repeated({ appointments: "note" }, [{ appointments: "note" }]), []);
  assert.deepEqual(repeated({ appointments: "off" }, [{ appointments: "off" }]), []);
  assert.deepEqual(repeated({ requests: true }, []), []);
});

test("accounts that cannot be read are left as they are, and settled once they can", () => {
  const s = store();
  try {
    s.store.settings.set("channels", "[{not json");
    settleContactRights(s.store);
    assert.equal(s.store.settings.get("channels"), "[{not json");
    s.store.settings.write("channels", [account("shop", { any_hour: true })]);
    settleContactRights(s.store);
    assert.deepEqual(s.store.settings.read("channels")[0]?.contacts, {});
  } finally {
    s.done();
  }
});
