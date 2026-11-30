import assert from "node:assert/strict";
import { test } from "node:test";
import type { VoiceStatus } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { createNativeVoice } from "../services/native-voice.ts";
import { createServices } from "../services/registry.ts";
import type { VoiceEngine, VoicePart } from "../services/voice-engine.ts";
import { callHandlers, type VoiceDeps } from "./calls.ts";
import type { CallContext } from "./context.ts";
import { mediaHandlers } from "./media.ts";
import { createRouter, type Handlers } from "./router.ts";

test("read-only local service probes leave a running clean core without an installation", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  try {
    const health = await env.client.call("system.health", {});
    t.diagnostic(`Running core: ${health.code_sha}`);
    for (const kind of ["speech", "transcription"] as const) {
      const result = await env.client.call("services.test", {
        service: {
          kind,
          dialect: "apx-voice",
          label: "APX",
          base_url: "http://127.0.0.1",
          enabled: true,
          needs_key: false,
        },
      });
      assert.equal(result.ok, false);
      const status = await env.client.call("voice.status", {});
      assert.equal(status.install, undefined);
      assert.equal(status.installed, false);
      assert.equal(status.hears_installed, false);
    }
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

for (const kind of ["speech", "transcription"] as const) {
  test(`local ${kind} checks never download; installation returns progress through an effect RPC`, async () => {
    const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
    const log = createLog("test", true);
    const ctx: CallContext = { transport: "internal", role: "operator", actor: "human", session: undefined, log };
    const requests: VoicePart[] = [];
    let progress: VoiceStatus["install"];
    let ready = false;
    const part = kind === "speech" ? "mouth" : "ears";
    const engine = {
      machine: () => ({ tier: "light", backend: "cpu", memory_gb: 8 }),
      installed: () => ready,
      install: () => progress,
      models: () => undefined,
      running: () => false,
      canFull: () => false,
      startInstall(request: VoicePart) {
        requests.push(request);
        progress = { state: "downloading", part: request, received: 0, total: 100 };
      },
    } as unknown as VoiceEngine;
    const services = createServices({
      store: env.core.store,
      secrets: env.core.secrets,
      home: env.home,
      log,
      voice: engine,
    });
    const native = createNativeVoice({ store: env.core.store, services, engine });
    const handlers: Partial<Handlers> = {
      ...mediaHandlers(services, env.core.store),
      ...callHandlers({ native, engine } as VoiceDeps),
    };
    const dispatch = createRouter(handlers as Handlers);
    const settings = {
      kind,
      dialect: "apx-voice",
      label: "APX",
      base_url: "http://127.0.0.1",
      enabled: true,
      needs_key: false,
    };
    try {
      env.core.store.settings.write("voice", { enabled: true });
      const check = async (expected: boolean) => {
        const result = await dispatch("services.test", { service: settings }, ctx);
        assert.ok(result.ok);
        assert.equal((result.result as { ok: boolean }).ok, expected);
      };
      await check(false);
      assert.deepEqual(requests, [], "read-only checks never provision a missing capability");
      const denied = await dispatch("voice.install", { part }, ctx);
      assert.equal(denied.ok, false, "installation requires an idempotency key");
      assert.deepEqual(requests, []);
      const started = await dispatch("voice.install", { part }, ctx, "first-install");
      assert.ok(started.ok);
      assert.equal((started.result as VoiceStatus).install?.state, "downloading");
      assert.equal(ready, false, "RPC returns before the cold download finishes");
      await check(false);
      assert.deepEqual(requests, [part], "checking pending installation does not restart it");
      progress = { state: "failed", part, received: 0, total: 100, error: "Download failed" };
      const failed = await dispatch("voice.status", {}, ctx);
      assert.ok(failed.ok);
      assert.equal((failed.result as VoiceStatus).install?.state, "failed");
      await check(false);
      assert.deepEqual(requests, [part], "checking failure does not retry a download");
      const retry = await dispatch("voice.install", { part }, ctx, "retry-install");
      assert.ok(retry.ok);
      assert.deepEqual(requests, [part, part]);
      ready = true;
      progress = undefined;
      await check(true);
      assert.deepEqual(requests, [part, part]);
    } finally {
      native.close();
      services.close();
      await env.core.close();
      await env.cleanup();
    }
  });
}
