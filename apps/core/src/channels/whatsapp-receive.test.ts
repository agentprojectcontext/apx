import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { makeEventBuffer } from "@whiskeysockets/baileys";
import type { Inbound } from "../domain/channels.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { fakeWhatsApp } from "./fake-whatsapp.test-support.ts";
import { type WaSocket, whatsappAdapter } from "./whatsapp.ts";

const TIMEOUT = "Buffer timeout reached, auto-flushing";

test("the Baileys buffer deadline degrades a reopened socket until a new message is released", async (t) => {
  const f = await fixture(t);
  const old = f.current();
  await f.reconnect();
  const replacement = f.current();
  assert.notEqual(replacement, old);
  const buffer = makeEventBuffer(replacement.logger as Parameters<typeof makeEventBuffer>[0]);
  buffer.on("messages.upsert", (upsert) => replacement.emit("messages.upsert", upsert));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  buffer.buffer();
  assert.equal(f.statuses.at(-1)?.state, "running");
  t.mock.timers.tick(30_000);
  assert.equal(f.statuses.at(-1)?.state, "error");
  assert.equal(buffer.isBuffering(), false);
  assert.equal(f.received.length, 0);
  t.mock.timers.reset();
  buffer.emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: { id: "CONTROL", remoteJid: "5491100000002@s.whatsapp.net", fromMe: false },
        message: { conversation: "Control message" },
      },
    ],
  });
  await waitFor(() => f.received.length === 1, "a notification from the replacement socket's buffer");
  assert.equal(f.statuses.at(-1)?.state, "running");
  assert.equal(f.statuses.at(-1)?.error, undefined);
});

test("receive degradation and recovery reach the channel protocol on a running sandbox core", async (t) => {
  const fake = fakeWhatsApp();
  let logger: { warn(...args: unknown[]): void } | undefined;
  const env = await startCore({
    llm: scriptedLlm(() => say("Received")),
    channelAdapters: {
      whatsapp: () =>
        whatsappAdapter({
          dir: `${env.home}/wa`,
          lib: async () => ({
            ...fake.lib,
            makeWASocket(opts) {
              logger = opts.logger as { warn(...args: unknown[]): void };
              return fake.lib.makeWASocket(opts);
            },
          }),
        }),
    },
  });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  await env.client.call("channels.set", {
    id: "whatsapp",
    channel: {
      type: "whatsapp",
      agent_id: "superagent",
      strangers: "ignore",
    },
  });
  const channel = async () => (await env.client.call("channels.list", {})).channels.find((c) => c.id === "whatsapp");
  await waitFor(async () => Boolean((await channel())?.qr), "a linking code");
  fake.scan();
  await waitFor(async () => (await channel())?.status === "running", "an open channel");
  assert.ok(logger);
  logger.warn(TIMEOUT);
  await waitFor(async () => (await channel())?.status === "error", "receive warning through the protocol");
  assert.match((await channel())?.error ?? "", /reception/);
  fake.message({ phone: "5491100000002@s.whatsapp.net", name: "Acme" }, "Control message");
  await waitFor(async () => (await channel())?.status === "running", "recovery through the protocol");
  assert.equal((await channel())?.error, undefined);
});

async function fixture(t: TestContext) {
  const temp = tempDir("apx-wa-receive-");
  const sockets: Array<{
    emit(event: string, value: unknown): void;
    logger: { warn(...args: unknown[]): void };
  }> = [];
  const statuses: Array<{ state: string; error?: string }> = [];
  const received: Inbound[] = [];
  const base = fakeWhatsApp().lib;
  const adapter = whatsappAdapter({
    dir: temp.path,
    lib: async () => ({
      ...base,
      makeWASocket(opts) {
        const listeners = new Map<string, (arg: never) => void>();
        const socket: WaSocket = {
          user: { id: "5491100000001@s.whatsapp.net" },
          ev: { on: (event, fn) => void listeners.set(event, fn) },
          async sendMessage() {
            return undefined;
          },
          async sendPresenceUpdate() {},
          async logout() {},
          end() {},
        };
        sockets.push({
          emit: (event, value) => listeners.get(event)?.(value as never),
          logger: opts.logger as { warn(...args: unknown[]): void },
        });
        return socket;
      },
    }),
  });
  t.after(async () => {
    await adapter.stop();
    await temp.remove();
  });
  await adapter.start({
    signal: new AbortController().signal,
    receive: (m) => void received.push(m),
    action() {},
    status: (state, error) => void statuses.push({ state, error }),
  });
  const current = () => {
    const s = sockets.at(-1);
    assert.ok(s);
    return s;
  };
  const open = () => current().emit("connection.update", { connection: "open" });
  const message = (type = "notify", fromMe = false, content = true) =>
    current().emit("messages.upsert", {
      type,
      messages: [
        {
          key: { id: "CONTROL", remoteJid: "5491100000002@s.whatsapp.net", fromMe },
          ...(content ? { message: { conversation: "Control message" } } : { messageStubType: 2 }),
        },
      ],
    });
  const reconnect = async () => {
    const count = sockets.length;
    fs.writeFileSync(path.join(temp.path, "creds.json"), "{}");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    current().emit("connection.update", {
      connection: "close",
      lastDisconnect: {
        error: { message: "Stream Errored (ack)", output: { statusCode: 500 } },
      },
    });
    t.mock.timers.tick(2_000);
    t.mock.timers.reset();
    await waitFor(() => sockets.length === count + 1, "a replacement socket");
    open();
  };
  open();
  return { adapter, current, statuses, received, open, message, reconnect };
}

test("an explicit receive buffer timeout degrades the open channel even without a log sink", async (t) => {
  const f = await fixture(t);
  f.current().logger.warn(TIMEOUT);
  assert.equal(f.statuses.at(-1)?.state, "error");
  assert.match(f.statuses.at(-1)?.error ?? "", /reception/i);
  f.open();
  assert.equal(f.statuses.at(-1)?.state, "error", "an open socket is not receive recovery");
  f.message("append");
  f.message("notify", true);
  f.message("notify", false, false);
  assert.equal(f.statuses.at(-1)?.state, "error", "history, echoes and undecrypted messages are not proof");
  f.message();
  await waitFor(() => f.received.length === 1, "the control message");
  assert.equal(f.statuses.at(-1)?.state, "running");
});

test("a replacement socket delivers incoming messages and clears existing receive degradation", async (t) => {
  const f = await fixture(t);
  f.current().logger.warn(TIMEOUT);
  const old = f.current();
  await f.reconnect();
  assert.equal(f.statuses.at(-1)?.state, "error");
  f.current().emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: { id: "STATUS", remoteJid: "status@broadcast", participant: "5491100000002@s.whatsapp.net" },
        message: { conversation: "Status update" },
      },
    ],
  });
  assert.equal(f.statuses.at(-1)?.state, "error", "a status is not proof of direct reception");
  assert.deepEqual(f.received, [], "a status is not an inbound chat message");
  f.message();
  await waitFor(() => f.received.length === 1, "reception after reconnect");
  assert.equal(f.statuses.at(-1)?.state, "running");
  old.logger.warn(TIMEOUT);
  old.emit("messages.upsert", { type: "notify", messages: [] });
  assert.equal(f.statuses.at(-1)?.state, "running", "retired sockets cannot change health");
});

test("a quiet reconnect and unrelated warnings do not claim receive failure", async (t) => {
  const f = await fixture(t);
  await f.reconnect();
  f.current().logger.warn("No session found to decrypt message");
  assert.equal(f.statuses.at(-1)?.state, "running");
  assert.equal(f.received.length, 0);
  await f.adapter.stop();
  const count = f.statuses.length;
  f.current().logger.warn(TIMEOUT);
  assert.equal(f.statuses.length, count, "stopped sockets cannot publish health");
});
