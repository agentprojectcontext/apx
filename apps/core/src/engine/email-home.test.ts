import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelInfo } from "@apx/protocol";
import { createMailReporter } from "../channels/mail-notices.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { createLog } from "../log.ts";
import { emailHomeCheck } from "./email-home.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

async function fixture() {
  const env = await startCore({ llm: scriptedLlm(() => say("Important mail arrived.")) });
  const store = env.core.store;
  await env.client.call("channels.set", {
    id: "mailbox",
    channel: {
      type: "email",
      agent_id: "superagent",
      enabled: false,
      email: {
        address: "user@example.com",
        home_notices: true,
        imap: { host: "localhost", port: 993, tls: "implicit" },
        smtp: { host: "localhost", port: 465, tls: "implicit" },
      },
    },
  });
  const channels = store.settings.read("channels").map((c) => ({ ...c, enabled: true }));
  store.settings.write("channels", channels);
  const person = store.persons.create({ name: "Billing", role: "contact", unreviewed: true });
  const message = store.messages.add({
    thread_id: HOME_THREAD_ID,
    author: { kind: "system" },
    parts: [{ type: "text", text: "[subject: Invoice]\nPayment due Friday" }],
  });
  const pending = [{ message: message.id, channel: "mailbox", person: person.id, sender: "billing@example.com" }];
  store.settings.write("email_home_pending", pending);
  const check = emailHomeCheck({ store, admit: (a) => env.core.engine.admit(a) });
  return { env, store, channels, person, message, pending, check };
}

test("an idle Home mail check leaves no persisted work when no mail is pending", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Ready")) });
  try {
    const store = env.core.store;
    const check = emailHomeCheck({ store, admit: (a) => env.core.engine.admit(a) });
    check.run(new Date(0));
    check.run(new Date(60_000));
    assert.equal(store.settings.get("email_home_pending"), undefined);
    assert.equal(store.runs.list(HOME_THREAD_ID).length, 0);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("enabling Home while an earlier email is being classified does not backfill that email", async () => {
  const f = await fixture();
  try {
    f.store.settings.write("email_home_pending", []);
    const channel = f.channels[0];
    assert.ok(channel?.email);
    const gate = Promise.withResolvers<string>();
    const report = createMailReporter({
      store: f.store,
      log: createLog("test", true),
      tell: () => false,
      judge: () => gate.promise,
    });
    const judged = report(
      { ...channel, email: { ...channel.email, home_notices: false } },
      f.person,
      "billing@example.com",
      "An invoice is overdue",
      HOME_THREAD_ID,
      f.message.id,
    );
    gate.resolve('{"important":true}');
    await judged;
    assert.deepEqual(f.store.settings.read("email_home_pending"), []);
  } finally {
    await f.env.core.close();
    await f.env.cleanup();
  }
});

test("important Email waits through quiet hours, consumes atomically and does not inherit a channel reply target", async () => {
  const f = await fixture();
  try {
    f.store.settings.write("notices", { ...f.store.settings.read("notices"), quiet_from: "00:00", quiet_to: "23:59" });
    f.check.run(new Date("2026-05-04T12:00:00Z"));
    assert.deepEqual(f.store.settings.read("email_home_pending"), f.pending);
    assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 0);
    const prefs = f.store.settings.read("notices");
    f.store.settings.write("notices", { ...prefs, quiet_from: undefined, quiet_to: undefined });
    const fails = emailHomeCheck({
      store: f.store,
      admit: () => {
        throw new Error("admission refused");
      },
    });
    assert.throws(() => fails.run(new Date(0)), /admission refused/);
    assert.deepEqual(f.store.settings.read("email_home_pending"), f.pending, "failed admission retains the reference");
    f.store.threads.mergeContext(HOME_THREAD_ID, { reply_to: { channel: "chat", conversation: "owner" } });
    f.check.run(new Date(0));
    const run = f.store.runs.list(HOME_THREAD_ID)[0];
    assert.equal(run?.input?.reply_to, null);
    assert.deepEqual(f.store.settings.read("email_home_pending"), []);
    f.check.run(new Date(0));
    assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 1);
  } finally {
    await f.env.core.close();
    await f.env.cleanup();
  }
});

test("Email announcements wait for account attention hours without rereading historical messages", async () => {
  const f = await fixture();
  try {
    f.store.settings.write("owner_profile", { ...f.store.settings.read("owner_profile"), timezone: "UTC" });
    f.store.settings.write(
      "channels",
      f.channels.map((c) => ({ ...c, hours: { days: [1], from: "09:00", to: "17:00" } })),
    );
    f.check.run(new Date("2026-05-04T08:00:00Z"));
    assert.deepEqual(f.store.settings.read("email_home_pending"), f.pending);
    f.check.run(new Date("2026-05-04T10:00:00Z"));
    assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 1);
    f.check.run(new Date("2026-05-04T10:01:00Z"));
    assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 1);
  } finally {
    await f.env.core.close();
    await f.env.cleanup();
  }
});

test("turning off account announcements, silencing or blocking a sender discards queued references", async () => {
  const f = await fixture();
  try {
    const email = f.channels[0]?.email;
    assert.ok(email);
    const patches: Partial<ChannelInfo>[] = [
      { enabled: false },
      { quiet: true },
      { email: { ...email, home_notices: false } },
      { email: { ...email, blocked: ["@example.com"] } },
      { email: { ...email, allowed: ["@northwind.example"] } },
    ];
    for (const patch of patches) {
      f.store.settings.write(
        "channels",
        f.channels.map((c) => ({ ...c, ...patch })),
      );
      f.store.settings.write("email_home_pending", f.pending);
      f.check.run(new Date(0));
      assert.deepEqual(f.store.settings.read("email_home_pending"), []);
      assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 0);
    }
    f.store.settings.write("channels", f.channels);
    f.store.persons.update(f.person.id, { muted: true });
    f.store.settings.write("email_home_pending", f.pending);
    f.check.run(new Date(0));
    assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 0);
    f.store.persons.update(f.person.id, { role: "blocked" });
    f.store.settings.write("email_home_pending", f.pending);
    f.check.run(new Date(0));
    assert.deepEqual(f.store.settings.read("email_home_pending"), []);
    assert.equal(f.store.runs.list(HOME_THREAD_ID).length, 0);
  } finally {
    await f.env.core.close();
    await f.env.cleanup();
  }
});
