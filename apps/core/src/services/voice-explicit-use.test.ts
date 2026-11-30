import assert from "node:assert/strict";
import { test } from "node:test";
import type { ServiceSettings } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { createNativeVoice } from "./native-voice.ts";
import { createServices } from "./registry.ts";
import type { VoiceEngine, VoicePart } from "./voice-engine.ts";

const local = (kind: "speech" | "transcription"): ServiceSettings => ({
  kind,
  dialect: "apx-voice",
  label: "APX",
  base_url: "http://127.0.0.1",
  enabled: true,
  needs_key: false,
});

for (const kind of ["speech", "transcription"] as const) {
  test(`explicit local ${kind} prepares only its capability and preserves remote preferences`, async () => {
    const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
    const requested: VoicePart[] = [];
    const installed = new Set<VoicePart>();
    let failure = false;
    let speechFailure = false;
    let remoteRequests = 0;
    const engine = {
      machine: () => ({ tier: "light", backend: "cpu", memory_gb: 8 }),
      install: () => undefined,
      models: () => undefined,
      running: () => false,
      canFull: () => false,
      installed: (part: VoicePart) => installed.has(part),
      startInstall(part: VoicePart) {
        requested.push(part);
        if (failure) throw new Error("Download failed");
        installed.add(part);
      },
      async whenInstalled(signal: AbortSignal, part: VoicePart = "all") {
        signal.throwIfAborted();
        requested.push(part);
        if (failure) throw new Error("Download failed");
        installed.add(part);
      },
      async speak() {
        if (speechFailure) throw new Error("Local synthesis failed");
        return { bytes: Buffer.from("audio"), mime: "audio/wav" };
      },
      async transcribe() {
        return "Hello";
      },
    } as unknown as VoiceEngine;
    const services = createServices({
      store: env.core.store,
      secrets: env.core.secrets,
      home: env.home,
      log: createLog("test", true),
      voice: engine,
      toPcm: async (bytes) => bytes,
      fetch: async () => {
        remoteRequests++;
        return new Response(Buffer.from("remote"), { headers: { "content-type": "audio/wav" } });
      },
    });
    const native = createNativeVoice({
      store: env.core.store,
      services,
      engine,
    });
    const part = kind === "speech" ? "mouth" : "ears";
    try {
      services.set("remote", {
        ...local("speech"),
        dialect: "openai-speech",
        label: "Remote",
        base_url: "https://example.test",
      });
      const before = env.core.store.settings.read("services");
      await services.info();
      const generic = await services.speak({ text: "Hello" }, AbortSignal.timeout(1000));
      assert.equal(generic.service.id, "remote");
      const remoteBeforeExplicitUse = remoteRequests;
      assert.deepEqual(requested, [], "status and generic remote requests never install local voice");
      assert.deepEqual(env.core.store.settings.read("services"), before);

      const use = async () => {
        if (kind === "speech")
          return services.speak({ text: "Hello", service: "apx-voice" }, AbortSignal.timeout(1000));
        if (native.enabled()) await native.install("ears");
        const result = await services.test(local(kind));
        if (!result.ok) throw new Error(result.detail);
        return result;
      };
      env.core.store.settings.write("voice", { enabled: false });
      await assert.rejects(use(), /turned off/);
      assert.deepEqual(requested, [], "explicit use does not override the owner's off switch");
      env.core.store.settings.write("voice", { enabled: true });
      failure = true;
      await assert.rejects(use(), /Download failed/);
      assert.equal(installed.size, 0);
      failure = false;
      if (kind === "speech") await native.install("mouth");
      const result = await use();
      if ("ok" in result) assert.equal(result.ok, true);
      else assert.equal(result.service.id, "apx-voice");
      assert.deepEqual(requested, [part, part], "failed setup is retried for the same part only");
      await use();
      assert.deepEqual(requested, [part, part], "ready installations are reused");
      if (kind === "speech") {
        speechFailure = true;
        await assert.rejects(use(), /Local synthesis failed/);
      }
      assert.equal(remoteRequests, remoteBeforeExplicitUse, "no explicit local request used a remote service");
      assert.deepEqual(
        env.core.store.settings.read("services"),
        before,
        "explicit local use never changes remote settings or order",
      );
    } finally {
      native.close();
      services.close();
      await env.core.close();
      await env.cleanup();
    }
  });
}
