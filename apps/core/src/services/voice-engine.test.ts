import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { createVoiceEngine, PORTABLE, PORTABLE_EARS, PORTABLE_MOUTH } from "./voice-engine.ts";

const quiet = { info() {}, warn() {}, error() {} };
type Spawn = typeof import("node:child_process").spawn;

const making = (args: string[]) => args[0] === "venv" || args[0] === "pip";

/** A stand-in for uv making the voice's environment (always fine) and its Python running engine.py: prints the given
 * lines, then exits with `code`. */
function fakeUv(lines: string[], code: number, seen: string[][]) {
  return ((_bin: string, args: string[]) => {
    if (making(args)) return fakeUv([], 0, [])(_bin, ["done"]);
    seen.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null as number | null,
      kill() {},
    });
    setImmediate(() => {
      for (const l of lines) child.stdout.write(`${l}\n`);
      if (code) child.stderr.write("could not reach the model hub\n");
      child.stdout.end();
      child.stderr.end();
      child.exitCode = code;
      child.emit("exit", code);
      child.emit("close", code);
    });
    return child;
  }) as unknown as Spawn;
}

test("the voice runs on Apple silicon with enough memory, the larger models from 32 GB or when picked, and says what is missing", (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const at = (
    platform: NodeJS.Platform,
    arch: string,
    memoryGb: number,
    uv = "/opt/homebrew/bin/uv",
    quality: "auto" | "light" | "full" = "auto",
  ) =>
    createVoiceEngine({
      log: quiet,
      home: tmp.path,
      platform,
      arch,
      memoryGb,
      uv: () => uv || undefined,
      quality: () => quality,
    });
  const cases = [
    [at("linux", "x64", 64), { tier: "light", backend: "cpu", memory_gb: 64 }],
    [at("darwin", "x64", 32), { tier: "light", backend: "cpu", memory_gb: 32 }],
    [at("linux", "arm64", 4), { tier: "light", backend: "cpu", memory_gb: 4 }],
    [at("win32", "x64", 8), { tier: "light", backend: "cpu", memory_gb: 8 }],
    [at("win32", "arm64", 32), { tier: "none", memory_gb: 32, missing: "platform" }],
    [at("darwin", "arm64", 6), { tier: "light", backend: "cpu", memory_gb: 6 }],
    [at("darwin", "arm64", 8), { tier: "light", memory_gb: 8 }],
    [at("darwin", "arm64", 24), { tier: "light", memory_gb: 24 }],
    [at("darwin", "arm64", 32), { tier: "full", memory_gb: 32 }],
    [at("darwin", "arm64", 24, undefined, "full"), { tier: "full", memory_gb: 24 }],
    [at("darwin", "arm64", 12, undefined, "full"), { tier: "light", memory_gb: 12 }],
    [at("darwin", "arm64", 64, undefined, "light"), { tier: "light", memory_gb: 64 }],
    [at("darwin", "arm64", 32, ""), { tier: "full", memory_gb: 32, missing: "uv" }],
  ] as const;
  for (const [engine, want] of cases) {
    assert.deepEqual(engine.machine(), want);
    assert.equal(engine.loading(), true, "nothing is started to find out");
    engine.close();
  }
});

test("installing downloads the models with their progress, and a call waits for it", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const seen: string[][] = [];
  const progress = ['{"received": 0, "total": 100}', '{"received": 60, "total": 100}', "not json"];
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "darwin",
    arch: "arm64",
    memoryGb: 24,
    uv: () => "/opt/homebrew/bin/uv",
    spawn: fakeUv(progress, 0, seen),
  });
  t.after(() => engine.close());

  assert.equal(engine.installed(), false);
  await engine.whenInstalled(AbortSignal.timeout(5000));
  assert.equal(engine.installed(), true);
  assert.equal(engine.install(), undefined, "nothing in progress once it is done");
  assert.ok(seen.some((a) => a.includes("--prefetch")));
  assert.equal(seen.filter((a) => a.includes("--prefetch")).length, 1, "downloaded once");
  const again = createVoiceEngine({ log: quiet, home: tmp.path, platform: "darwin", arch: "arm64", memoryGb: 24 });
  assert.equal(
    createVoiceEngine({
      log: quiet,
      home: tmp.path,
      platform: "darwin",
      arch: "arm64",
      memoryGb: 24,
      quality: () => "full",
    }).installed(),
    false,
    "the larger models are another download",
  );
  assert.equal(again.installed(), true, "known on disk at the next start, without asking the engine");
  again.close();
});

test("requests for different CPU capabilities during installation are preserved and a call waits for its own models", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const seen: string[][] = [];
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "linux",
    arch: "x64",
    memoryGb: 4,
    uv: () => "uv",
    spawn: fakeUv([], 0, seen),
  });
  t.after(() => engine.close());
  engine.startInstall("ears");
  engine.startInstall("mouth");
  engine.startInstall("ears");
  await engine.whenInstalled(new AbortController().signal);
  assert.deepEqual(
    seen.filter((args) => args.includes("--prefetch")).map((args) => args[0]),
    [PORTABLE_EARS, PORTABLE_MOUTH, PORTABLE],
  );
  assert.equal(engine.installed("ears"), true);
  assert.equal(engine.installed("mouth"), true);
  assert.equal(engine.installed(), true);
  assert.equal(engine.install(), undefined);
});

test("CPU hearing installs independently, does not reuse MLX markers and upgrades only when speech is requested", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  fs.mkdirSync(path.join(tmp.path, "voice"));
  fs.writeFileSync(path.join(tmp.path, "voice", "installed-light.json"), JSON.stringify({ rev: 2 }));
  const seen: string[][] = [];
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "linux",
    arch: "x64",
    memoryGb: 4,
    uv: () => "uv",
    spawn: fakeUv(['{"received":100,"total":100}'], 0, seen),
  });
  t.after(() => engine.close());
  assert.equal(engine.installed("ears"), false);
  assert.equal(engine.canFull(), false);
  assert.match(engine.models()?.hears ?? "", /Whisper base/);
  engine.startInstall("ears");
  await waitFor(async () => engine.installed("ears"), "CPU hearing installed");
  assert.equal(engine.installed(), false, "speech is not advertised by a hearing-only install");
  assert.ok(seen.some((args) => args[0] === PORTABLE_EARS && args.includes("ears")));
  engine.startInstall("all");
  await waitFor(async () => engine.installed(), "CPU speech installed");
  assert.equal(seen.filter((args) => args[0] === PORTABLE).length, 1);
  assert.equal(seen.filter((args) => args[0] === PORTABLE_EARS).length, 1);
});

test("CPU speech installs without marking hearing or a complete call as installed", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const seen: string[][] = [];
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "linux",
    arch: "x64",
    memoryGb: 4,
    uv: () => "uv",
    spawn: fakeUv([], 0, seen),
  });
  t.after(() => engine.close());
  engine.startInstall("mouth");
  await waitFor(async () => engine.installed("mouth"), "CPU speech installed");
  assert.equal(engine.installed("ears"), false);
  assert.equal(engine.installed(), false);
  assert.ok(seen.some((args) => args[0] === PORTABLE_MOUTH && args.includes("mouth")));
});

test("a download that fails says why, and a call waiting for it gives up", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "darwin",
    arch: "arm64",
    memoryGb: 24,
    uv: () => "/opt/homebrew/bin/uv",
    spawn: fakeUv(['{"received": 5, "total": 100}'], 1, []),
  });
  t.after(() => engine.close());
  engine.startInstall();
  await waitFor(async () => engine.install()?.state === "failed", "the download fails");
  assert.deepEqual(engine.install(), {
    state: "failed",
    received: 5,
    total: 100,
    error: "could not reach the model hub",
    part: "all",
  });
  assert.equal(engine.installed(), false);
  await assert.rejects(engine.whenInstalled(AbortSignal.timeout(5000)), /could not reach the model hub/);
});

test("a machine that cannot run the voice refuses to install it", (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const engine = createVoiceEngine({ log: quiet, home: tmp.path, platform: "win32", arch: "arm64", memoryGb: 64 });
  t.after(() => engine.close());
  assert.throws(() => engine.startInstall(), /cannot run on this computer/);
});

test("models installed before a change of models count as missing, so the new ones download before they are used", (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const at = () => createVoiceEngine({ log: quiet, home: tmp.path, platform: "darwin", arch: "arm64", memoryGb: 24 });
  const dir = path.join(tmp.path, "voice");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "installed-light.json"), JSON.stringify({ at: "2026-11-01T00:00:00.000Z" }));
  const old = at();
  assert.equal(old.installed(), false);
  old.close();
});

test("a call is told how long the voice usually takes to load, from its recent loads on this Mac", (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "darwin",
    arch: "arm64",
    memoryGb: 24,
    uv: () => "/opt/homebrew/bin/uv",
  });
  t.after(() => engine.close());
  assert.equal(engine.expectedWait(), undefined, "unknown before the first load");
  fs.mkdirSync(path.join(tmp.path, "voice"), { recursive: true });
  // One slow load among usual ones does not set the wait: the middle of the last three does.
  const loads = { start: [3, 4, 3], draft: [57, 2.3, 2.5], mouth: [3.3, 2.1, 3], broken: "x" };
  fs.writeFileSync(path.join(tmp.path, "voice", "load-light.json"), JSON.stringify(loads));
  assert.equal(engine.expectedWait(), 9);
});

test("a Mac without uv is not missing anything: installing downloads uv first, then the voice with it", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const seen: string[][] = [];
  const bins: string[] = [];
  let have: string | undefined;
  const spawn = fakeUv(['{"received": 1, "total": 1}'], 0, seen);
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "darwin",
    arch: "arm64",
    memoryGb: 24,
    uvProgram: {
      now: () => have,
      downloadable: true,
      path: async () => {
        have = "/apx/bin/uv";
        return have;
      },
    },
    spawn: ((bin: string, args: string[], o: object) => {
      bins.push(bin);
      return spawn(bin, args, o as never);
    }) as unknown as Spawn,
  });
  t.after(() => engine.close());
  assert.equal(engine.machine().missing, undefined);
  await engine.whenInstalled(AbortSignal.timeout(5000));
  assert.equal(bins.length, 3);
  assert.deepEqual(bins.slice(0, 2), ["/apx/bin/uv", "/apx/bin/uv"], "uv makes the environment");
  assert.ok(bins[2]?.startsWith(path.join(tmp.path, "voice-env", "engine-")), "its Python downloads the models");
  assert.ok(seen[0]?.includes("--prefetch"));
});

test("a voice still starting counts as loading, so a call shows its wait from the start", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  fs.mkdirSync(path.join(tmp.path, "voice"), { recursive: true });
  fs.writeFileSync(path.join(tmp.path, "voice", "installed-light.json"), JSON.stringify({ rev: 2 }));
  // An engine that never answers its health check until it is stopped.
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null as number | null,
    kill() {},
  });
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "darwin",
    arch: "arm64",
    memoryGb: 24,
    uv: () => "/opt/homebrew/bin/uv",
    spawn: ((bin: string, args: string[]) => (making(args) ? fakeUv([], 0, [])(bin, args) : child)) as unknown as Spawn,
  });
  t.after(() => engine.close());
  // Stopped however the test ends, so its start gives up at once.
  t.after(() => {
    child.exitCode = 1;
    child.emit("exit", 1);
    child.emit("close", 1);
  });
  engine.prepare();
  await waitFor(() => engine.running(), "the engine to be starting");
  assert.equal(engine.loading(), true);
});

test("downloading only what hears asks the engine for that part and counts as hearing, not as the whole voice", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const seen: string[][] = [];
  const engine = createVoiceEngine({
    log: quiet,
    home: tmp.path,
    platform: "darwin",
    arch: "arm64",
    memoryGb: 24,
    uv: () => "/opt/homebrew/bin/uv",
    spawn: fakeUv(['{"received": 1, "total": 1}'], 0, seen),
  });
  t.after(() => engine.close());
  engine.startInstall("ears");
  assert.equal(engine.install()?.part, "ears");
  await waitFor(() => engine.installed("ears"), "what hears to be on disk");
  assert.deepEqual(seen[0]?.slice(-3), ["--prefetch", "--part", "ears"]);
  assert.equal(engine.installed(), false, "the speaking voice is still to download");
  assert.equal(seen.length, 1, "no second download follows on its own");
});
