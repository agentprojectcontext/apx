import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import type { VoicePart } from "./voice-engine.ts";

test("explicit local speech reaches its installer through the running core without changing remote choices", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const engine = env.core.voice.engine;
  const requested: VoicePart[] = [];
  let ready = false;
  engine.installed = () => ready;
  engine.whenInstalled = async (signal: AbortSignal, part: VoicePart = "all") => {
    signal.throwIfAborted();
    requested.push(part);
    ready = true;
  };
  engine.speak = async () => ({ bytes: Buffer.from("speech"), mime: "audio/wav" });
  try {
    t.diagnostic(`Running core: ${(await env.client.call("system.health", {})).code_sha}`);
    assert.deepEqual(requested, [], "boot does not install");
    const before = env.core.store.settings.read("services");
    const result = await env.client.call("media.speak", { text: "Hello", service: "apx-voice" });
    assert.equal(result.service, "APX");
    assert.deepEqual(requested, ["mouth"]);
    await env.client.call("media.speak", { text: "Hello again", service: "apx-voice" });
    assert.deepEqual(requested, ["mouth"], "second use reuses the installation");
    assert.deepEqual(env.core.store.settings.read("services"), before);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("explicit local transcription installation starts only ears; probing never downloads", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const requested: VoicePart[] = [];
  let ready = false;
  env.core.voice.engine.installed = () => ready;
  env.core.voice.engine.startInstall = (part: VoicePart = "all") => {
    requested.push(part);
  };
  const service = {
    kind: "transcription" as const,
    dialect: "apx-voice" as const,
    label: "APX",
    base_url: "http://127.0.0.1",
    enabled: true,
    needs_key: false,
  };
  try {
    assert.equal((await env.client.call("services.test", { service })).ok, false);
    assert.deepEqual(requested, [], "the read-only service test does not install");
    await env.client.call("voice.install", { part: "ears" });
    assert.deepEqual(requested, ["ears"]);
    ready = true;
    assert.equal((await env.client.call("services.test", { service })).ok, true);
    assert.deepEqual(requested, ["ears"]);
    await env.client.call("voice.set", { enabled: false });
    ready = false;
    assert.match((await env.client.call("services.test", { service })).detail ?? "", /turned off/);
    assert.deepEqual(requested, ["ears"]);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
