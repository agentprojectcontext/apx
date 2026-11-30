import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { samePath } from "../paths.ts";
import { tempDir } from "../testkit/platform.ts";
import { ensureVoiceEnv, sweepVoiceEnvs, voiceEnvDir } from "./voice-env.ts";

const quiet = { info() {}, warn() {}, error() {} };
type Spawn = typeof import("node:child_process").spawn;

const script = (deps: string[]) =>
  [
    "# /// script",
    '# requires-python = ">=3.12,<3.13"',
    "# dependencies = [",
    ...deps.map((d) => `#   "${d}",`),
    "# ]",
    "# ///",
    'print("voice")',
    "",
  ].join("\n");

/** Writes engine.py with these packages in a folder of its own, as each checkout of the code has it. */
function engineAt(root: string, checkout: string, deps = ["fastapi>=0.115", "mlx-audio==0.5.0"]) {
  const file = path.join(root, checkout, "apps", "core", "src", "voice", "engine.py");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, script(deps));
  return file;
}

/** A stand-in for uv: records each call and exits with `code` (stderr says why when it fails). */
function fakeUv(calls: string[][], code = 0) {
  return ((_bin: string, args: string[]) => {
    calls.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill() {},
    });
    setImmediate(() => {
      if (code) child.stderr.write("No solution found when resolving dependencies\n");
      child.stdout.end();
      child.stderr.end();
      child.emit("exit", code, null);
      child.emit("close", code);
    });
    return child;
  }) as unknown as Spawn;
}

test("two checkouts of the voice share one environment, installed once", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const home = path.join(tmp.path, "home");
  const calls: string[][] = [];
  const deps = { home, log: quiet, spawn: fakeUv(calls), platform: "darwin" as const };
  const main = engineAt(tmp.path, "apx");
  const worktree = engineAt(tmp.path, path.join("apx", ".claude", "worktrees", "voice-fix"));

  const first = await ensureVoiceEnv(deps, main, "/opt/homebrew/bin/uv");
  const second = await ensureVoiceEnv(deps, worktree, "/opt/homebrew/bin/uv");
  assert.equal(first, second);
  assert.equal(first, path.join(voiceEnvDir(home, main), "bin", "python"));
  assert.ok(first.startsWith(path.join(home, "voice-env", "engine-")));
  assert.deepEqual(
    calls.map((a) => a.slice(0, 2)),
    [
      ["venv", "--no-project"],
      ["pip", "install"],
    ],
    "made once, from the first checkout's declaration",
  );
  assert.ok(calls[0]?.includes(">=3.12,<3.13"), "with the Python the script asks for");
  assert.equal(calls[1]?.at(-1), main, "its packages are the ones the script declares");
});

test("a change of the voice's packages installs them again, in an environment of its own", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const home = path.join(tmp.path, "home");
  const calls: string[][] = [];
  const deps = { home, log: quiet, spawn: fakeUv(calls), platform: "darwin" as const };
  const engine = engineAt(tmp.path, "apx");
  const before = await ensureVoiceEnv(deps, engine, "uv");
  assert.equal(calls.length, 2);
  await ensureVoiceEnv(deps, engine, "uv");
  assert.equal(calls.length, 2, "nothing changed: nothing installed");

  fs.writeFileSync(engine, script(["fastapi>=0.115", "mlx-audio==0.6.0"]));
  const after = await ensureVoiceEnv(deps, engine, "uv");
  assert.notEqual(after, before);
  assert.equal(calls.length, 4, "installed again");

  // The older one goes once nothing runs from it.
  const removed = await sweepVoiceEnvs({ home, log: quiet, scripts: [engine], processes: async () => [] });
  assert.deepEqual(removed, [path.dirname(path.dirname(before))]);
  assert.ok(fs.existsSync(path.dirname(path.dirname(after))));
});

test("CPU capability environments are shared across checkouts and their current profiles survive sweeping", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const home = path.join(tmp.path, "home");
  const scripts: string[] = [];
  const calls: string[][] = [];
  const deps = { home, log: quiet, spawn: fakeUv(calls) };
  for (const name of ["portable_mouth", "portable_ears", "portable"]) {
    const first = path.join(tmp.path, "first", `${name}.py`);
    const second = path.join(tmp.path, "second", `${name}.py`);
    for (const file of [first, second]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, script(["numpy>=1.26"]));
      fs.mkdirSync(path.join(path.dirname(file), "locks"), { recursive: true });
      fs.writeFileSync(path.join(path.dirname(file), "locks", "python.json"), "{}");
      fs.writeFileSync(
        path.join(path.dirname(file), "locks", `${name}-${process.platform}-${process.arch}.txt`),
        `numpy==2.2.6 --hash=sha256:${"a".repeat(64)}`,
      );
    }
    assert.ok(samePath(await ensureVoiceEnv(deps, first, "uv"), await ensureVoiceEnv(deps, second, "uv")));
    scripts.push(first);
  }
  assert.equal(calls.length, 9, "one make per capability, not per checkout");
  const old = path.join(home, "voice-env", "portable_mouth-0000000000000000");
  fs.mkdirSync(old);
  const removed = await sweepVoiceEnvs({ home, log: quiet, scripts, processes: async () => [] });
  assert.deepEqual(removed, [old]);
  for (const file of scripts) assert.ok(fs.existsSync(voiceEnvDir(home, file)));
});

test("an environment left half made is made again, and a failed install says why", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const home = path.join(tmp.path, "home");
  const engine = engineAt(tmp.path, "apx");
  const dir = voiceEnvDir(home, engine);
  fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
  const failing = { home, log: quiet, spawn: fakeUv([], 1), platform: "darwin" as const };
  await assert.rejects(ensureVoiceEnv(failing, engine, "uv"), /packages could not be installed: No solution found/);
  assert.equal(fs.existsSync(path.join(dir, "lib")), false, "what was left is gone");
  assert.equal(fs.existsSync(`${dir}.lock`), false, "and its lock with it");

  const calls: string[][] = [];
  await ensureVoiceEnv({ home, log: quiet, spawn: fakeUv(calls), platform: "darwin" }, engine, "uv");
  assert.equal(calls.length, 2, "tried again the next time");
});

/** An environment as `uv run --script` leaves it in uv's cache. */
function uvEnv(cache: string, name: string, prompt: string, packages: string[], ageMin = 120) {
  const dir = path.join(cache, "environments-v2", name);
  const site = path.join(dir, "lib", "python3.12", "site-packages");
  fs.mkdirSync(site, { recursive: true });
  for (const p of packages) fs.mkdirSync(path.join(site, p));
  fs.writeFileSync(path.join(dir, "pyvenv.cfg"), `home = /usr/bin\nversion_info = 3.12\nprompt = ${prompt}\n`);
  const at = new Date(NOW - ageMin * 60_000);
  fs.utimesSync(site, at, at);
  fs.utimesSync(dir, at, at);
  return dir;
}
const NOW = Date.parse("2026-11-28T12:00:00Z");
const VOICE = ["mlx_audio", "faster_whisper", "fastapi", "numpy"];

test("the sweep leaves shared uv environments intact even with the exact same voice dependencies", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const home = path.join(tmp.path, "home");
  const cache = path.join(tmp.path, "uv-cache");
  const previousCache = process.env.UV_CACHE_DIR;
  process.env.UV_CACHE_DIR = cache;
  t.after(() => {
    if (previousCache === undefined) delete process.env.UV_CACHE_DIR;
    else process.env.UV_CACHE_DIR = previousCache;
  });
  const engine = engineAt(tmp.path, "apx");
  const stale = uvEnv(cache, "engine-8267d458346e2c4a", "engine.py", VOICE);
  const running = uvEnv(cache, "engine-bb569b2f6c9fd4a4", "engine.py", VOICE);
  const qvox = uvEnv(cache, "engine-mlx-3901731617a254b9", "engine_mlx.py", ["mlx_audio", "fastapi"]);
  const other = uvEnv(cache, "engine-0123456789abcdef", "engine.py", ["torch"]);
  const installing = uvEnv(cache, "engine-c78b7a18f7403766", "engine.py", VOICE, 5);
  const remote = uvEnv(cache, "remote-3a0411378d674b10", "remote.py", [
    "fastapi",
    "onnxruntime",
    "transformers",
    "uvicorn",
  ]);
  const server = uvEnv(cache, "server-3799613e907a144c", "server.py", VOICE);
  const ps = [
    `/opt/homebrew/bin/uv run --script ${engine} --port 63717`,
    `${path.join(running, "bin", "python3")} ${engine} --port 63717`,
    `${path.join(qvox, "bin", "python3")} ~/work/qvox/engine_mlx.py`,
  ];
  const removed = await sweepVoiceEnvs({
    home,
    log: quiet,
    scripts: [engine],
    processes: async () => ps,
  });
  assert.deepEqual(removed, []);
  for (const kept of [stale, remote, running, qvox, other, installing, server]) {
    assert.ok(fs.existsSync(kept), kept);
  }
  assert.equal(
    fs.readFileSync(path.join(remote, "pyvenv.cfg"), "utf8"),
    "home = /usr/bin\nversion_info = 3.12\nprompt = remote.py\n",
    "another project's remote.py with all four matching packages is not APX provenance",
  );
});

test("the sweep keeps APX's own environment and any one in use, and removes nothing when processes cannot be listed", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const home = path.join(tmp.path, "home");
  const engine = engineAt(tmp.path, "apx");
  const current = voiceEnvDir(home, engine);
  const older = path.join(home, "voice-env", "engine-00000000000000aa");
  const busy = path.join(home, "voice-env", "engine-00000000000000bb");
  const installing = path.join(home, "voice-env", "remote-00000000000000cc");
  for (const d of [current, older, busy, installing]) fs.mkdirSync(path.join(d, "bin"), { recursive: true });
  fs.writeFileSync(`${installing}.lock`, String(process.pid));
  const cache = path.join(tmp.path, "uv-cache");
  const stale = uvEnv(cache, "engine-8267d458346e2c4a", "engine.py", VOICE);

  const blind = await sweepVoiceEnvs({
    home,
    log: quiet,
    scripts: [engine],
    processes: async () => undefined,
  });
  assert.deepEqual(blind, []);
  assert.ok(fs.existsSync(stale) && fs.existsSync(older));

  const removed = await sweepVoiceEnvs({
    home,
    log: quiet,
    scripts: [engine],
    processes: async () => [`${path.join(busy, "bin", "python")} ${engine} --port 5000`],
  });
  assert.deepEqual(removed, [older]);
  assert.ok(fs.existsSync(stale), "legacy environments in the shared uv cache stay");
  assert.ok(fs.existsSync(current), "the environment this core runs the voice in stays");
  assert.ok(fs.existsSync(busy), "one another core still runs from stays");
  assert.ok(fs.existsSync(installing), "one with an active installation lock stays");
});
