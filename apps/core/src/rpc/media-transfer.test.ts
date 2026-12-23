import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { downloadMedia } from "@apx/protocol/media-download";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

test("bounded media reads retain media.get authorization and legacy responses", async (t) => {
  const token = "test-media-transfer";
  const { core, client, home, cleanup } = await startCore({ token, llm: scriptedLlm(() => say("Done")) });
  t.after(async () => {
    await core.close();
    await cleanup();
  });
  const file = path.join(home, "fixture.mp4");
  const data = Buffer.alloc(1048579, 42);
  data[1048578] = 9;
  fs.writeFileSync(file, data);
  const { id } = core.store.media.add({ kind: "file", path: file, mime: "video/mp4", bytes: data.length });
  const chunks: Uint8Array[] = [];
  const meta = await downloadMedia(client, id, (c) => {
    assert.notEqual(typeof c, "string");
    if (typeof c !== "string") chunks.push(c);
  });
  assert.equal(meta.bytes, data.length);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [1048576, 3],
  );
  assert.ok(Buffer.concat(chunks).equals(data));
  assert.equal((await client.call("media.get", { id })).data, data.toString("base64"));
  for (const options of [{}, { token, actor: "agent" as const }]) {
    const denied = new ApxClient({ url: core.url, ...options });
    await assert.rejects(
      downloadMedia(denied, id, () => assert.fail()),
      { code: "unauthorized" },
    );
  }
  await assert.rejects(client.call("media.get", { id, offset: data.length }), { code: "bad_request" });
  const legacy = await fetch(`${core.url}/rpc/media.get`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const body = await legacy.text();
  assert.equal(Number(legacy.headers.get("content-length")), Buffer.byteLength(body));
  assert.equal(legacy.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(JSON.parse(body), {
    ok: true,
    result: { mime: "video/mp4", bytes: data.length, data: data.toString("base64") },
  });
  fs.truncateSync(file, 1);
  await assert.rejects(client.call("media.get", { id }), /Incomplete file/);
  await assert.rejects(
    downloadMedia(client, id, () => assert.fail()),
    /Incomplete file/,
  );
});

test("retry a truncated block without writing partial data; negotiate with strict older cores", async (t) => {
  const client = new ApxClient({ url: "http://localhost" });
  const replies = [
    new Response(new Uint8Array(1), {
      headers: { "content-type": "application/octet-stream", "x-apx-offset": "0", "x-apx-size": "2" },
    }),
    new Response(new Uint8Array(2), {
      headers: { "content-type": "application/octet-stream", "x-apx-offset": "0", "x-apx-size": "2" },
    }),
    Response.json({ ok: false, error: { code: "bad_request", message: "invalid params" } }, { status: 400 }),
    Response.json({ ok: true, result: { bytes: 1, data: "AA==", mime: "audio/wav" } }),
  ];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  const writes: unknown[] = [];
  for (let i = 0; i < 2; i++) await downloadMedia(client, "med_test", (c) => writes.push(c));
  assert.deepEqual(writes, [new Uint8Array(2), "AA=="]);
});
