import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { createNativeVoice } from "./native-voice.ts";
import { createServices } from "./registry.ts";
import type { VoiceEngine, VoicePart } from "./voice-engine.ts";

test("a clean home explains how to use local speech without changing remote preferences", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const log = createLog("test", true);
  const installs: VoicePart[] = [];
  const engine = {
    machine: () => ({ tier: "light", backend: "cpu", memory_gb: 8 }),
    installed: () => false,
    install: () => undefined,
    running: () => false,
    canFull: () => false,
    models: () => undefined,
    startInstall: (part: VoicePart) => installs.push(part),
  } as unknown as VoiceEngine;
  const services = createServices({ store: env.core.store, secrets: env.core.secrets, home: env.home, log });
  const native = createNativeVoice({ store: env.core.store, services, engine });
  try {
    env.core.store.settings.write("voice", { enabled: true });
    native.boot();
    assert.deepEqual(installs, [], "opening APX must not install speech, even when enabled before restart");
    await assert.rejects(
      services.speak({ text: "Hello", service: "apx-voice" }, AbortSignal.timeout(1000)),
      /turn it on in Settings.*install speaking/,
    );
    await assert.rejects(
      services.speak({ text: "Hello" }, AbortSignal.timeout(1000)),
      /turn it on in Settings.*install speaking/,
    );
    services.set("remote", {
      kind: "speech",
      dialect: "openai-speech",
      label: "Remote voice",
      base_url: "https://example.test",
      enabled: true,
      needs_key: false,
    });
    const before = env.core.store.settings.read("services");
    await assert.rejects(
      services.speak({ text: "Hello", service: "apx-voice" }, AbortSignal.timeout(1000)),
      /turn it on in Settings.*install speaking/,
    );
    assert.deepEqual(env.core.store.settings.read("services"), before);
    assert.deepEqual(installs, [], "an explanation does not silently install anything");
    native.set({ enabled: true });
    assert.deepEqual(installs, ["mouth", "ears"], "explicit local activation installs speech and transcription");
    assert.deepEqual(env.core.store.settings.read("services"), before, "remote choices remain intact");
  } finally {
    native.close();
    services.close();
    await env.core.close();
    await env.cleanup();
  }
});

test("media.speak in a running clean core explains local activation through the protocol", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  try {
    const health = await env.client.call("system.health", {});
    t.diagnostic(`Running core: ${health.code_sha}`);
    await assert.rejects(env.client.call("media.speak", { text: "Hello" }), /turn it on in Settings.*install speaking/);
    await env.client.call("voice.set", { enabled: false });
    await assert.rejects(env.client.call("media.speak", { text: "Hello", service: "apx-voice" }), /turned off/);
    assert.deepEqual(
      env.core.store.settings.read("services").filter((s) => s.kind === "speech"),
      [],
    );
    assert.equal(env.core.voice.engine.install(), undefined, "an explanation does not trigger an install");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
