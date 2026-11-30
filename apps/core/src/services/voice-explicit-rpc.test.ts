import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers } from "../testkit/platform.ts";
import type { VoicePart } from "./voice-engine.ts";

test("explicit local speech reaches its installer through the running core without changing remote choices", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const engine = env.core.voice.engine;
  const requested: VoicePart[] = [];
  let ready = false;
  const timers = manualTimers();
  const deadlines: number[] = [];
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    if (ms < 120_000) return timeout(ms);
    deadlines.push(ms);
    const controller = new AbortController();
    timers.after(ms, () => controller.abort(new DOMException("Speech deadline elapsed", "TimeoutError")));
    return controller.signal;
  });
  engine.installed = () => ready;
  engine.whenInstalled = async (signal: AbortSignal, part: VoicePart = "all") => {
    requested.push(part);
    timers.tick(6 * 60_000);
    signal.throwIfAborted();
    ready = true;
  };
  engine.speak = async () => ({ bytes: Buffer.from("speech"), mime: "audio/wav" });
  try {
    t.diagnostic(`Running core: ${(await env.client.call("system.health", {})).code_sha}`);
    assert.deepEqual(requested, [], "boot does not install");
    const before = env.core.store.settings.read("services");
    const result = await env.client.call("media.speak", { text: "Hello", service: "apx-voice" });
    assert.equal(result.service, "APX");
    assert.deepEqual(deadlines, [55 * 60_000 + 30_000, 55 * 60_000], "the client gives the core time to answer");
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
