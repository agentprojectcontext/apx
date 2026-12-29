import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { emailAdapter } from "./email.ts";
import { parseMail } from "./email-mime.ts";
import { fakeImap, fakeSmtp, mail } from "./fake-email.test-support.ts";

/** The owner's own sends are never withheld by the notice budget. */
function sentNow<R extends object>(r: R): Exclude<R, { withheld: unknown }> {
  assert.ok(!("withheld" in r), "sent now");
  return r as Exclude<R, { withheld: unknown }>;
}

const address = "user@example.com";
const pass = "test-password";
const signature = {
  transport: "smtp" as const,
  account: "email",
  sender: address,
  enabled: true,
  text: "Acme",
  html: '<table role="presentation"><tr><td style="padding:6px 0 0"><a href="https://example.com">Acme</a><img src="https://example.com/logo.png" alt="Logo"></td></tr></table>',
};
const parts = (raw: string) =>
  [
    ...raw.matchAll(
      /Content-Type: text\/(?:plain|html); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]*)(?=\r\n--|$)/g,
    ),
  ].map((m) => Buffer.from(m[1] ?? "", "base64").toString("utf8"));

test("the production SMTP factory resolves signatures by channel and sender; omission survives the outbox", async () => {
  const dir = tempDir("apx-email-signatures-");
  const imap = await fakeImap({ user: address, pass });
  const smtp = await fakeSmtp({ user: address, pass });
  const env = await startCore({ home: dir.path, llm: scriptedLlm(() => say("Acknowledged")) });
  try {
    await env.client.call("channels.set", {
      id: "email",
      token: pass,
      channel: {
        type: "email",
        agent_id: "superagent",
        email: {
          address,
          imap: { host: "127.0.0.1", port: imap.port, tls: "none" },
          smtp: { host: "127.0.0.1", port: smtp.port, tls: "none" },
        },
      },
    });
    await waitFor(
      async () =>
        (await env.client.call("channels.list", {})).channels.some((c) => c.id === "email" && c.status === "running"),
      "email channel running",
    );
    await env.client.call("email.signatures_set", {
      signatures: [
        { ...signature, account: "different", text: "Wrong channel" },
        { ...signature, sender: "alias@example.com", text: "Wrong sender" },
        signature,
      ],
    });
    await env.client.call("email.signature_default_set", {
      signature: { enabled: true, text: "Global", html: "<b>Global</b>" },
      expected: null,
    });
    const preview = async () =>
      (await env.client.call("mail.routes", { preview: true })).routes.find((r) => r.id === "email")?.signature;
    assert.deepEqual(await preview(), { text: signature.text, html: signature.html });
    assert.equal((await env.client.call("mail.routes", {})).routes[0]?.signature, undefined);
    const receipt = await env.client.call("mail.send", {
      key: "draft:card",
      route: { kind: "channel", id: "email" },
      to: ["user@example.org"],
      subject: "Card",
      body: "Hello",
    });
    assert.deepEqual(parts(smtp.sent.at(-1)?.raw ?? ""), [
      "Hello\r\n\r\n-- \r\nAcme",
      `Hello<br><br><div>${signature.html}</div>`,
    ]);
    const contact = env.core.store.persons.create({ name: "Acme contact", role: "contact" });
    env.core.store.persons.link(contact.id, { channel: "email", external_id: "contact@example.com" });
    const sent = sentNow(await env.client.call("channels.message", { person: contact.id, text: "Hello" }));
    assert.equal(sent.delivery.state, "sent");
    const first = smtp.sent.at(-1);
    assert.ok(first);
    assert.deepEqual(parts(first.raw), ["Hello\r\n\r\n-- \r\nAcme", `Hello<br><br><div>${signature.html}</div>`]);
    const omitted = sentNow(
      await env.client.call("channels.message", { person: contact.id, text: "No footer", omit_signature: true }),
    );
    assert.equal(omitted.delivery.state, "sent");
    assert.deepEqual(parts(smtp.sent.at(-1)?.raw ?? ""), ["No footer"]);
    await env.client.call("channels.send", { thread: sent.thread, text: "Direct", omit_signature: true });
    await waitFor(() => smtp.sent.some((m) => parts(m.raw)[0] === "Direct"), "direct send without signature");
    const original = mail({ from: "contact@example.com", to: address, subject: "Plan", text: "Please confirm" });
    imap.deliver(original.raw);
    await waitFor(
      () => smtp.sent.some((m) => parts(m.raw)[0] === "Acknowledged\r\n\r\n-- \r\nAcme"),
      "signed automated reply",
    );
    const reply = smtp.sent.find((m) => parts(m.raw)[0] === "Acknowledged\r\n\r\n-- \r\nAcme");
    assert.ok(reply);
    assert.equal(parseMail(Buffer.from(reply.raw, "latin1")).headers.get("in-reply-to")?.[0], original.id);
    await env.client.call("email.signatures_set", { signatures: [{ ...signature, enabled: false }] });
    assert.equal(await preview(), undefined);
    await env.client.call("channels.message", { person: contact.id, text: "Disabled" });
    assert.deepEqual(parts(smtp.sent.at(-1)?.raw ?? ""), ["Disabled"]);
    await env.client.call("email.signatures_set", { signatures: [] });
    assert.deepEqual(await preview(), { text: "Global", html: "<b>Global</b>" });
    assert.deepEqual(receipt.signature, { text: signature.text, html: signature.html });
    const query = { sent: [receipt.key] };
    assert.deepEqual((await env.client.call("mail.routes", { ...query, preview: true })).sent, [receipt]);
    assert.equal((await env.client.call("mail.routes", query)).sent[0]?.signature, undefined);
    assert.equal((await env.client.call("mail.discard", { key: receipt.key })).signature, undefined);
    assert.deepEqual((await env.client.call("mail.routes", { preview: true })).sent, []);
    await env.client.call("channels.message", { person: contact.id, text: "Fallback" });
    assert.deepEqual(parts(smtp.sent.at(-1)?.raw ?? ""), [
      "Fallback\r\n\r\n-- \r\nGlobal",
      "Fallback<br><br><div><b>Global</b></div>",
    ]);
    await env.client.call("channels.message", { person: contact.id, text: "Omit default", omit_signature: true });
    assert.deepEqual(parts(smtp.sent.at(-1)?.raw ?? ""), ["Omit default"]);
    await env.client.call("channels.message", { person: contact.id, text: "Signed\n\n-- \nGlobal" });
    assert.equal(parts(smtp.sent.at(-1)?.raw ?? "")[0], "Signed\r\n\r\n-- \r\nGlobal");
  } finally {
    await env.core.close();
    await imap.close();
    await smtp.close();
    await env.cleanup();
  }
});

test("SMTP signatures retain attachments and do not duplicate a pre-signed message", async () => {
  const dir = tempDir("apx-email-signature-files-");
  const smtp = await fakeSmtp({ user: address, pass });
  const endpoint = { host: "127.0.0.1", port: smtp.port, tls: "none" as const };
  const adapter = emailAdapter(
    {
      id: "email",
      type: "email",
      agent_id: "superagent",
      label: "Email",
      enabled: true,
      strangers: "pair",
      concurrency: "queue",
      owner_thread: "home",
      email: {
        address,
        imap: endpoint,
        smtp: endpoint,
        mailbox: "INBOX",
        allowed: [],
        blocked: [],
        trust_unverified: false,
      },
    },
    pass,
    { dir: path.join(dir.path, "channel"), signature: () => signature },
  );
  try {
    await adapter.send("contact@example.com", { text: "Hello\n\n-- \nAcme" }, [
      { name: "note.txt", kind: "file", mime: "text/plain", data: Buffer.from("Attachment") },
    ]);
    const sent = smtp.sent.at(-1);
    assert.ok(sent);
    assert.equal(parts(sent.raw)[0], "Hello\r\n\r\n-- \r\nAcme");
    assert.ok(sent.raw.includes("multipart/mixed"));
    assert.ok(sent.raw.includes("multipart/alternative"));
    assert.deepEqual(
      parseMail(Buffer.from(sent.raw, "latin1")).attachments.map((a) => a.name),
      ["note.txt"],
    );
  } finally {
    await adapter.stop();
    await smtp.close();
    await dir.remove();
  }
});
