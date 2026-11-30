import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { test } from "node:test";
import { samePath } from "../paths.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { createVoiceEngine, ENGINE, PORTABLE, PORTABLE_EARS, PORTABLE_MOUTH, REMOTE } from "./voice-engine.ts";
import { voiceEnvDir } from "./voice-env.ts";

const quiet = { info() {}, warn() {}, error() {} };

// A protocol stand-in, not synthesis: the real child lifecycle exercises capability isolation and reuse.
const server = `
const http = require('node:http');
http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.end(req.url.startsWith('/transcribe') ? JSON.stringify({text: 'Hello'}) : 'audio');
  });
}).listen(Number(process.argv[1]), '127.0.0.1');
`;

for (const backend of ["cpu", "cpu-full", "mlx", "services"] as const) {
  test(`${backend}: speech, transcription and calls use only their own package environments and reuse their process`, async (t) => {
    const cpu = backend === "cpu" || backend === "cpu-full";
    const first =
      backend === "cpu" ? PORTABLE_MOUTH : backend === "cpu-full" ? PORTABLE : backend === "mlx" ? ENGINE : REMOTE;
    const expected = backend === "cpu" ? [PORTABLE_MOUTH, PORTABLE_EARS, PORTABLE] : [first];
    const requirement = (script: string) =>
      cpu ? path.join(path.dirname(script), "locks", `${path.basename(script, ".py")}-linux-x64.txt`) : script;
    const tmp = tempDir();
    const children: ReturnType<typeof spawn>[] = [];
    const packages: string[][] = [];
    const engines: { bin: string; script: string | undefined }[] = [];
    const engine = createVoiceEngine({
      home: tmp.path,
      log: quiet,
      platform: cpu ? "linux" : "darwin",
      arch: cpu ? "x64" : "arm64",
      memoryGb: cpu ? 4 : 24,
      services: backend === "services",
      uv: () => "uv",
      spawn: ((bin: string, args: string[], options: Parameters<typeof spawn>[2]) => {
        let child: ReturnType<typeof spawn>;
        if (args[0] === "python" || args[0] === "venv" || args[0] === "pip") {
          packages.push(args);
          child = spawn(process.execPath, ["-e", ""], options);
        } else if (args.includes("--prefetch")) {
          child = spawn(process.execPath, ["-e", ""], options);
        } else {
          engines.push({ bin, script: args[0] });
          child = spawn(process.execPath, ["-e", server, args.at(-1) ?? ""], options);
        }
        children.push(child);
        return child;
      }) as typeof spawn,
    });
    t.after(async () => {
      engine.close();
      await Promise.all(
        children.map(async (child) => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          const closed = once(child, "close");
          child.kill();
          await closed;
        }),
      );
      tmp.remove();
    });
    if (backend === "cpu-full") {
      engine.startInstall("all");
      await waitFor(() => engine.installed("all"), "full install to finish");
    }
    const signal = AbortSignal.timeout(15_000);
    await engine.speak("Hello", "en", signal);
    await engine.speak("Again", "en", signal);
    assert.deepEqual(
      engines.map((e) => e.script),
      [first],
    );
    assert.deepEqual(
      packages.filter((a) => a[0] === "pip").map((a) => a.at(-1)),
      [requirement(first)],
    );
    assert.equal(engine.loading(), backend === "cpu", "only full environments can make calls ready");
    assert.equal(await engine.transcribe(Buffer.alloc(320), "en", signal), "Hello");
    engine.prepare();
    await waitFor(() => !engine.loading(), "full call engine to be ready");
    assert.deepEqual(
      engines.map((e) => e.script),
      expected,
    );
    assert.deepEqual(
      packages.filter((a) => a[0] === "pip").map((a) => a.at(-1)),
      expected.map(requirement),
    );
    for (const { bin, script } of engines) {
      assert.ok(
        samePath(
          bin,
          path.join(
            voiceEnvDir(tmp.path, script ?? "", cpu ? "linux" : "darwin", cpu ? "x64" : "arm64"),
            "bin",
            "python",
          ),
        ),
      );
    }
    await engine.speak("Still available", "en", signal);
    assert.equal(engines.length, expected.length, "installing another capability does not replace the speech process");
    engine.restart();
    assert.equal(engine.running(), false, "restart stops every idle capability");
  });
}
