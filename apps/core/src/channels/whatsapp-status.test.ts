import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { DEFAULT_CONNECTION_CONFIG, decodeBinaryNode, initAuthCreds, makeWASocket } from "@whiskeysockets/baileys";
import { WebSocketServer } from "ws";
import { waitFor } from "../testkit/platform.ts";

test("the WhatsApp client acknowledges an unfamiliar status stanza from the offline backlog", async () => {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const frames: Buffer[] = [];
  server.on("connection", (peer) => {
    peer.on("message", (data) => {
      frames.push(Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)]));
    });
  });
  const creds = initAuthCreds();
  creds.me = { id: "5491100000001:1@s.whatsapp.net", name: "Acme" };
  const logger = DEFAULT_CONNECTION_CONFIG.logger.child({});
  logger.level = "silent";
  const client = makeWASocket({
    waWebSocketUrl: `ws://127.0.0.1:${address.port}`,
    auth: {
      creds,
      keys: {
        async get() {
          return {};
        },
        async set() {},
      },
    },
    logger,
  });
  try {
    await waitFor(() => frames.length === 1, "the client hello");
    // Dispatch a decoded notification without a real WhatsApp account or Noise session.
    client.ws.emit("CB:status", {
      tag: "status",
      attrs: {
        id: "STATUS_CONTROL",
        from: "status@broadcast",
        participant: "5491100000002@s.whatsapp.net",
        type: "text",
        offline: "1",
        t: "1",
      },
    });
    await waitFor(() => frames.length > 1, "an acknowledgement for the offline status");
    const frame = frames[1];
    assert.ok(frame);
    const ack = await decodeBinaryNode(frame.subarray(3));
    assert.equal(ack.tag, "ack");
    assert.equal(ack.attrs.class, "status");
    assert.equal(ack.attrs.id, "STATUS_CONTROL");
  } finally {
    // Close the transport first so the pending handshake sees its close event.
    await client.ws.close();
    await client.end(undefined);
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
