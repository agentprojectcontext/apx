// Pairing a phone with Google ships off: with no build settings for it nothing offers it and no way of it answers.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { GOOGLE_PHONE_NEWS } from "../news/google-phone.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const hex = "a".repeat(64);

test("with Google pairing off, the panel has nothing to show and nobody opens or answers a request", async () => {
  assert.deepEqual(await env.client.call("devices.link_state", {}), {
    origin: null,
    signed_in: false,
    until: null,
    requests: [],
  });
  const refused = /phone_link_closed/;
  await assert.rejects(env.client.call("devices.link_window", { enabled: true }), refused);
  await assert.rejects(env.client.call("devices.link_decide", { id: hex, approve: true }), refused);
  await assert.rejects(env.client.call("devices.link_request", { instance: hex, proof: hex }), refused);
  assert.deepEqual(await env.client.call("devices.link_status", { id: hex, secret: hex, device_hash: hex }), {
    state: "closed",
  });
  await assert.rejects(
    env.client.call("devices.link_finish", { id: hex, action: "claim", secret: hex, device_hash: hex } as never),
    refused,
  );
  assert.deepEqual((await env.client.call("devices.list", {})).devices, []);
});

test("nor do the news tell it", () => {
  assert.equal(GOOGLE_PHONE_NEWS.applies?.({ googlePhone: false } as never), false);
  assert.equal(GOOGLE_PHONE_NEWS.applies?.({} as never), false);
});
