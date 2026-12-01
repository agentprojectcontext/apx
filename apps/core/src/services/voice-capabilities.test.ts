import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { samePath } from "../paths.ts";
import { findProgram } from "../programs.ts";
import { writeZip } from "../skills/zip.ts";
import { scaled, tempDir, waitFor } from "../testkit/platform.ts";
import { createUv } from "./uv.ts";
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
    const platform = backend === "cpu" ? "win32" : backend === "cpu-full" ? "linux" : "darwin";
    const arch = cpu ? "x64" : "arm64";
    const first =
      backend === "cpu" ? PORTABLE_MOUTH : backend === "cpu-full" ? PORTABLE : backend === "mlx" ? ENGINE : REMOTE;
    const expected = backend === "cpu" ? [PORTABLE_MOUTH, PORTABLE_EARS, PORTABLE] : [first];
    const requirement = (script: string) =>
      cpu
        ? path.join(path.dirname(script), "locks", `${path.basename(script, ".py")}-${platform}-${arch}.txt`)
        : script;
    const tmp = tempDir();
    const hostDir = path.join(tmp.path, "host-bin");
    const hostUv = path.join(hostDir, process.platform === "win32" ? "uv.exe" : "uv");
    const dir = path.join(tmp.path, "apx-bin");
    const ownUv = path.join(dir, "uv.exe");
    const old = backend === "cpu";
    const archive = writeZip([{ path: "uv.exe", data: Buffer.from("verified uv") }]);
    let downloads = 0;
    let probes = 0;
    fs.mkdirSync(hostDir);
    fs.writeFileSync(hostUv, old ? "old uv" : "compatible uv", { mode: 0o755 });
    const uvProgram = createUv({
      dir,
      log: quiet,
      platform,
      arch,
      find: (name) => findProgram(name, hostDir),
      build: { name: "uv-test", sha: crypto.createHash("sha256").update(archive).digest("hex") },
      fetchImpl: async () => {
        downloads++;
        return new Response(archive);
      },
      execHelp: async (bin: string, args: string[]) => {
        probes++;
        if (old && samePath(bin, hostUv) && args.includes("--python-downloads-json-url")) {
          throw new Error("unexpected argument '--python-downloads-json-url'");
        }
        return `Usage: uv ${args[0]} [OPTIONS]`;
      },
    });
    const children = new Map<ReturnType<typeof spawn>, Promise<unknown>>();
    const packages: string[][] = [];
    const provisioners: string[] = [];
    const engines: { bin: string; script: string | undefined }[] = [];
    const engine = createVoiceEngine({
      home: tmp.path,
      log: quiet,
      platform,
      arch,
      memoryGb: cpu ? 4 : 24,
      services: backend === "services",
      uvProgram,
      spawn: ((bin: string, args: string[], options: Parameters<typeof spawn>[2]) => {
        let child: ReturnType<typeof spawn>;
        if (args[0] === "python" || args[0] === "venv" || args[0] === "pip") {
          packages.push(args);
          provisioners.push(bin);
          const rejects = old && samePath(bin, hostUv) && args.includes("--python-downloads-json-url");
          child = spawn(process.execPath, ["-e", rejects ? "throw Error('unsupported uv flag')" : ""], options);
        } else if (args.includes("--prefetch")) {
          child = spawn(process.execPath, ["-e", ""], options);
        } else {
          engines.push({ bin, script: args[0] });
          child = spawn(process.execPath, ["-e", server, args.at(-1) ?? ""], options);
        }
        children.set(child, once(child, "close"));
        return child;
      }) as typeof spawn,
    });
    t.after(async () => {
      engine.close();
      for (const child of children.keys()) {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      }
      await Promise.all(children.values());
      tmp.remove();
    });
    const io = { ms: 15_000 };
    if (backend === "cpu-full") {
      engine.startInstall("all");
      await waitFor(() => engine.installed("all"), "full install to finish", io);
    }
    const signal = AbortSignal.timeout(scaled(45_000));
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
    await waitFor(() => !engine.loading(), "full call engine to be ready", io);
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
            voiceEnvDir(tmp.path, script ?? "", platform, arch),
            ...(platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]),
          ),
        ),
      );
    }
    await engine.speak("Still available", "en", signal);
    assert.equal(engines.length, expected.length, "installing another capability does not replace the speech process");
    engine.restart();
    assert.equal(engine.running(), false, "restart stops every idle capability");
    await engine.speak("Reuse the installed packages", "en", signal);
    assert.equal(packages.length, expected.length * (cpu ? 3 : 2));
    assert.ok(provisioners.every((bin) => samePath(bin, old ? ownUv : hostUv)));
    assert.equal(downloads, old ? 1 : 0);
    assert.equal(probes, old ? 1 : cpu ? 3 : 0);
    assert.equal(fs.readFileSync(hostUv, "utf8"), old ? "old uv" : "compatible uv");
  });
}
