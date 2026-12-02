import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { NEWS, newsFacts } from "../news/entries.ts";
import { createNativeVoice } from "./native-voice.ts";
import { createServices } from "./registry.ts";
import type { VoiceEngine, VoicePart } from "./voice-engine.ts";

async function setup() {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const installed = new Set<VoicePart>();
  const started: VoicePart[] = [];
  const engine = {
    machine: () => ({ tier: "light", backend: "cpu", memory_gb: 8 }),
    installed: (part: VoicePart) => installed.has(part),
    install: () => undefined,
    running: () => false,
    canFull: () => false,
    models: () => undefined,
    startInstall: (part: VoicePart) => started.push(part),
  } as unknown as VoiceEngine;
  const services = createServices({
    store: env.core.store,
    secrets: env.core.secrets,
    home: env.home,
    log: createLog("test", true),
  });
  const native = createNativeVoice({ store: env.core.store, services, engine });
  const done = async () => {
    native.close();
    services.close();
    await env.core.close();
    await env.cleanup();
  };
  return { env, installed, started, native, done };
}

test("voice on with its models missing: nothing downloads at start, and the owner is told", async () => {
  const { env, installed, started, native, done } = await setup();
  try {
    const entry = NEWS.find((n) => n.id === "voice-models-missing");
    assert.ok(entry);
    const facts = () => newsFacts(env.core.store, { voiceMissing: native.missingParts() });
    assert.equal(entry.applies(facts()), false, "a voice the owner never turned on is not announced");
    env.core.store.settings.write("voice", { enabled: true });
    native.boot();
    assert.deepEqual(started, [], "opening APX downloads nothing");
    assert.equal(entry.applies(facts()), true, "enabled and missing raises the notice");
    installed.add("mouth");
    assert.equal(entry.applies(facts()), true, "hearing is still missing");
    installed.add("ears");
    assert.equal(entry.applies(facts()), false, "nothing missing, nothing to tell");
  } finally {
    await done();
  }
});

test("installing without a part brings speech and transcription; a part asked for brings only it", async () => {
  const { started, installed, native, done } = await setup();
  try {
    await native.install();
    assert.deepEqual(started, ["mouth", "ears"]);
    installed.add("ears");
    started.length = 0;
    await native.install();
    assert.deepEqual(started, ["mouth"], "what is on disk is not downloaded again");
    started.length = 0;
    await native.install("ears");
    assert.deepEqual(started, [], "an installed part is skipped");
    installed.clear();
    await native.install("ears");
    assert.deepEqual(started, ["ears"]);
  } finally {
    await done();
  }
});

test("turning the voice on, as the super-agent does, installs speech and transcription", async () => {
  const { started, native, done } = await setup();
  try {
    native.set({ enabled: true });
    assert.deepEqual(started, ["mouth", "ears"]);
  } finally {
    await done();
  }
});
