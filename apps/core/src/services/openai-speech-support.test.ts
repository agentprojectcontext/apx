// covers: speech.ts, registry.ts, call-audio.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { createCallAudio } from "./call-audio.ts";
import { createNativeVoice } from "./native-voice.ts";
import { openaiSpeechSupport } from "./openai-speech-support.ts";
import { createServices } from "./registry.ts";
import { speak } from "./speech.ts";
import type { ServiceConfig } from "./types.ts";
import { createVoiceEngine } from "./voice-engine.ts";

const shutdown = Date.parse("2027-01-06T00:00:00Z");
const legacy = ["tts-1", "tts-1-hd", "gpt-4o-mini-tts", "gpt-4o-mini-tts-2025-03-20", "gpt-4o-mini-tts-2025-12-15"];
const service: ServiceConfig = {
  id: "old-voice",
  kind: "speech",
  dialect: "openai-speech",
  label: "Old voice",
  base_url: "https://api.openai.com/v1",
  enabled: true,
  needs_key: true,
  voice: "alloy",
  style: "calm",
};
const signal = () => new AbortController().signal;

test("legacy OpenAI speech preserves the saved contract until shutdown, then refuses without a request", async () => {
  const bodies: unknown[] = [];
  const fake: typeof fetch = async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/audio/speech");
    bodies.push(JSON.parse(String(init?.body)));
    return new Response("audio", { headers: { "content-type": "audio/mpeg" } });
  };
  for (const model of [undefined, ...legacy]) {
    const cfg = { ...service, ...(model ? { model } : {}) };
    assert.equal(openaiSpeechSupport(cfg, shutdown - 1), "retiring");
    const out = await speak(cfg, { text: "Hello" }, "test-key", signal(), fake, () => shutdown - 1);
    assert.equal(out.bytes.toString(), "audio");
    assert.equal(out.mime, "audio/mpeg");
    assert.deepEqual(bodies.at(-1), {
      input: "Hello",
      response_format: "mp3",
      model: model ?? "tts-1",
      voice: "alloy",
      instructions: "calm",
    });
    const before = bodies.length;
    assert.equal(openaiSpeechSupport(cfg, shutdown), "unavailable");
    await assert.rejects(
      speak(cfg, { text: "Hello" }, "test-key", signal(), fake, () => shutdown),
      /Choose another speech service/,
    );
    assert.equal(bodies.length, before);
  }
});

test("retirement does not affect other OpenAI service kinds", () => {
  assert.equal(
    openaiSpeechSupport({ ...service, kind: "transcription", dialect: "openai-transcribe" }, shutdown),
    undefined,
  );
  assert.equal(openaiSpeechSupport({ ...service, kind: "image", dialect: "openai-images" }, shutdown), undefined);
});

test("Realtime and unknown official models are never posted to the legacy API", async () => {
  let calls = 0;
  const fake: typeof fetch = async () => {
    calls++;
    return new Response("audio");
  };
  for (const model of ["gpt-realtime-2.1-mini", "unverified-speech"]) {
    await assert.rejects(
      speak({ ...service, model }, { text: "Hello" }, undefined, signal(), fake, () => shutdown - 1),
      /no longer supported/,
    );
  }
  assert.equal(calls, 0);
});

test("compatible endpoints retain all models and voice options after official shutdown", async () => {
  for (const base_url of [
    "http://127.0.0.1:5111/v1",
    "https://api.openai.com.example.test/v1",
    "https://example.test/api.openai.com",
  ]) {
    for (const model of [undefined, ...legacy, "gpt-realtime-2.1-mini", "custom-voice"]) {
      const cfg = {
        ...service,
        base_url,
        language: "es",
        clone: "speaker.wav",
        ref_text: "Hello",
        temperature: 0.5,
        ...(model ? { model } : {}),
      };
      assert.equal(openaiSpeechSupport(cfg, shutdown), undefined);
      let body: unknown;
      const fake: typeof fetch = async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return new Response("audio", { headers: { "content-type": "audio/wav" } });
      };
      assert.equal(
        (
          await speak(
            cfg,
            { text: "Hello", voice: "narrator", style: "bright" },
            undefined,
            signal(),
            fake,
            () => shutdown,
          )
        ).mime,
        "audio/wav",
      );
      assert.deepEqual(body, {
        input: "Hello",
        response_format: "wav",
        ...(model ? { model } : {}),
        voice: "narrator",
        instruct: "bright",
        language: "es",
        clone: "speaker.wav",
        ref_text: "Hello",
        temperature: 0.5,
      });
    }
  }
});

test("a connection probe completing across shutdown cannot restore availability or model choices", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  let clock = shutdown - 1;
  const services = createServices({
    store: env.core.store,
    secrets: env.core.secrets,
    home: env.home,
    log: createLog("test", true),
    now: () => clock,
    fetch: async () => {
      clock = shutdown;
      return Response.json({ data: legacy.map((id) => ({ id })) });
    },
  });
  try {
    services.set(service.id, service, "test-key");
    assert.equal((await services.info("speech")).find((s) => s.id === service.id)?.status, "unreachable");
    clock = shutdown - 1;
    const probe = await services.test(service, service.id);
    assert.equal(probe.speech_support, "unavailable");
    assert.equal(probe.ok, false);
    assert.equal(probe.models, undefined);
  } finally {
    services.close();
    await env.core.close();
    await env.cleanup();
  }
});

test("retirement crosses cached health without rewriting settings, keys, order or explicit call selections", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  let clock = shutdown - 1;
  const requests: string[] = [];
  const log = createLog("test", true);
  const services = createServices({
    store: env.core.store,
    secrets: env.core.secrets,
    home: env.home,
    log,
    now: () => clock,
    fetch: async (url) => {
      requests.push(String(url));
      return String(url).endsWith("/models")
        ? Response.json({ data: [...legacy, "gpt-realtime-2.1-mini", "unverified-chat"].map((id) => ({ id })) })
        : new Response("audio", { headers: { "content-type": "audio/wav" } });
    },
  });
  const engine = createVoiceEngine({ log, home: env.home, platform: "linux", arch: "x64", uv: () => "uv" });
  const native = createNativeVoice({ store: env.core.store, services, engine });
  const audio = createCallAudio({
    store: env.core.store,
    home: env.home,
    log,
    native,
    engine,
    services,
    uv: () => "uv",
    now: () => clock,
  });
  try {
    t.diagnostic(`Isolated core: ${(await env.client.call("system.health", {})).code_sha}`);
    services.set(service.id, { ...service, model: "tts-1-hd" }, "test-key");
    services.set("custom", {
      ...service,
      label: "Custom",
      base_url: "http://example.test/v1",
      needs_key: false,
      model: "custom-voice",
    });
    native.set({ call_engine: "services", call_speech: service.id });
    const before = env.core.store.settings.read("services");
    const selection = env.core.store.settings.read("voice");
    assert.equal((await services.info("speech")).find((s) => s.id === service.id)?.speech_support, "retiring");
    const probe = await services.test(service, service.id);
    assert.equal(probe.speech_support, "retiring");
    assert.deepEqual(probe.models, legacy, "a listed Realtime or chat model is not an eligible speech choice");
    assert.deepEqual(
      (await services.test({ ...service, base_url: "https://example.test/v1" })).models,
      [...legacy, "gpt-realtime-2.1-mini", "unverified-chat"],
      "custom servers keep their own model contracts",
    );
    assert.equal(audio.hasService("speech", service.id), true);
    assert.equal(audio.callServices()?.speech, service.id);
    clock = shutdown;
    const count = requests.length;
    const info = (await services.info("speech")).find((s) => s.id === service.id);
    assert.equal(info?.speech_support, "unavailable");
    assert.equal(info?.status, "unreachable", "cached success cannot outlive shutdown");
    assert.equal(info?.key_set, true);
    assert.equal((await services.test(service, service.id)).ok, false);
    await assert.rejects(
      services.speak({ text: "Hello", service: service.id }, signal()),
      /Choose another speech service/,
    );
    assert.equal(requests.length, count, "no probe, synthesis or silent provider fallback for explicit legacy use");
    assert.equal(audio.hasService("speech", service.id), false);
    assert.equal(audio.callServices()?.speech, service.id, "explicit unavailable choice is preserved, not replaced");
    assert.deepEqual(env.core.store.settings.read("services"), before);
    assert.deepEqual(env.core.store.settings.read("voice"), selection);
    native.set({ call_speech: null });
    assert.equal(audio.callServices()?.speech, "custom", "automatic selection uses eligible services only");
    assert.equal((await services.speak({ text: "Hello", service: "custom" }, signal())).service.id, "custom");
    assert.equal(requests.at(-1), "http://example.test/v1/audio/speech");
  } finally {
    audio.remote.close();
    native.close();
    engine.close();
    services.close();
    await env.core.close();
    await env.cleanup();
  }
});
