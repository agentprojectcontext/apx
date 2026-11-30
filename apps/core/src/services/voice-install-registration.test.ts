import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { waitFor } from "../testkit/platform.ts";
import { createNativeVoice } from "./native-voice.ts";
import { createServices } from "./registry.ts";
import { createVoiceEngine, type VoicePart } from "./voice-engine.ts";

for (const platform of ["linux", "darwin"] as const) {
  for (const part of ["mouth", "ears", "all"] as const satisfies readonly VoicePart[]) {
    for (const outcome of ["success", "failure", "disabled", "closed"] as const) {
      test(`${platform} ${part} installation ${outcome} updates service availability synchronously without reordering`, async () => {
        const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
        const log = createLog("test", true);
        const child = () =>
          Object.assign(new EventEmitter(), {
            stdout: new PassThrough(),
            stderr: new PassThrough(),
            exitCode: null as number | null,
            kill() {},
          });
        let download: ReturnType<typeof child> | undefined;
        const spawn = ((_bin: string, args: string[]) => {
          const proc = child();
          if (args.includes("--prefetch")) download = proc;
          else
            setImmediate(() => {
              proc.stdout.end();
              proc.stderr.end();
              proc.exitCode = 0;
              proc.emit("exit", 0);
              proc.emit("close", 0);
            });
          return proc;
        }) as unknown as typeof import("node:child_process").spawn;
        const engine = createVoiceEngine({
          home: env.home,
          log,
          platform,
          arch: platform === "darwin" ? "arm64" : "x64",
          memoryGb: 8,
          uv: () => "uv",
          spawn,
        });
        const services = createServices({
          store: env.core.store,
          secrets: env.core.secrets,
          home: env.home,
          log,
          voice: engine,
        });
        const native = createNativeVoice({ store: env.core.store, services, engine, log, auto: false });
        try {
          for (const kind of ["speech", "transcription"] as const) {
            for (const id of ["first", "second"])
              services.set(`${kind}-${id}`, {
                kind,
                dialect: kind === "speech" ? "openai-speech" : "openai-transcribe",
                label: "Existing service",
                base_url: "https://example.test",
                enabled: true,
                needs_key: false,
              });
          }
          native.boot();
          if (outcome === "disabled") native.set({ enabled: false });
          if (outcome === "closed") native.close();
          engine.startInstall(part);
          const proc = await waitFor(async () => download, "prefetch child starts");
          const code = outcome === "failure" ? 1 : 0;
          proc.stdout.end();
          proc.stderr.end();
          proc.exitCode = code;
          proc.emit("exit", code);
          proc.emit("close", code);
          // No timer or asynchronous wait between the completed download and service lookup.
          for (const [kind, id, supported] of [
            ["speech", "apx-voice", part !== "ears"],
            ["transcription", "apx-voice-ears", part !== "mouth"],
          ] as const) {
            const registered = outcome === "success" && supported;
            assert.equal(services.has(id), registered);
            assert.equal(engine.installed(kind === "speech" ? "mouth" : "ears"), outcome !== "failure" && supported);
            const ids = env.core.store.settings
              .read("services")
              .filter((s) => s.kind === kind)
              .map((s) => s.id);
            assert.deepEqual(ids, [`${kind}-first`, `${kind}-second`, ...(registered ? [id] : [])]);
          }
        } finally {
          native.close();
          services.close();
          engine.close();
          await env.core.close();
          await env.cleanup();
        }
      });
    }
  }
}
