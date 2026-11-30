import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { ensureVoiceEnv } from "./voice-env.ts";

const quiet = { info() {}, warn() {}, error() {} };
type Spawn = typeof import("node:child_process").spawn;

function fixture(root: string) {
  const script = path.join(root, "portable_mouth.py");
  fs.writeFileSync(script, '# /// script\n# requires-python = ">=3.12,<3.13"\n# dependencies = ["numpy"]\n# ///\n');
  fs.mkdirSync(path.join(root, "locks"));
  fs.writeFileSync(path.join(root, "locks", "python.json"), "{}");
  const lock = path.join(root, "locks", "portable_mouth-linux-x64.txt");
  fs.writeFileSync(lock, `numpy==2.2.6 --hash=sha256:${"a".repeat(64)}\n`);
  return { script, lock };
}

test("CPU installation fixes Python, index, wheel policy and transitive hashes; changing its lock invalidates readiness", async (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const { script, lock } = fixture(tmp.path);
  const calls: string[][] = [];
  const run = ((_bin: string, args: string[]) => {
    calls.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill() {},
    });
    setImmediate(() => {
      child.stdout.end();
      child.stderr.end();
      child.emit("exit", 0, null);
      child.emit("close", 0);
    });
    return child;
  }) as unknown as Spawn;
  const deps = { home: path.join(tmp.path, "home"), log: quiet, spawn: run, platform: "linux" as const, arch: "x64" };
  const first = await ensureVoiceEnv(deps, script, "uv");
  assert.deepEqual(calls[0]?.slice(0, 2), ["python", "install"]);
  assert.ok(calls[0]?.includes("--python-downloads-json-url"));
  assert.ok(calls[1]?.includes("--managed-python"));
  assert.ok(calls[1]?.includes("--no-python-downloads"));
  assert.ok(calls[1]?.includes("cpython-3.12.12"));
  assert.ok(calls.every((args) => args.includes("--no-config")));
  const pip = calls[2] ?? [];
  assert.ok(pip.includes("--require-hashes"));
  assert.equal(pip[pip.indexOf("--only-binary") + 1], ":all:");
  assert.equal(pip[pip.indexOf("--default-index") + 1], "https://pypi.org/simple");
  assert.equal(pip.at(-1), lock);
  assert.equal(await ensureVoiceEnv(deps, script, "uv"), first);
  assert.equal(calls.length, 3);
  fs.appendFileSync(lock, "# reviewed lock revision\n");
  assert.notEqual(await ensureVoiceEnv(deps, script, "uv"), first);
  assert.equal(calls.length, 6);
});

test("an unsupported CPU wheel platform fails before starting an installer, never falling back to an unpinned resolution", (t) => {
  const tmp = tempDir();
  t.after(() => tmp.remove());
  const { script } = fixture(tmp.path);
  const deps = {
    home: tmp.path,
    log: quiet,
    platform: "win32" as const,
    arch: "arm64",
    spawn: (() => {
      throw new Error("unexpected installer");
    }) as unknown as Spawn,
  };
  assert.throws(() => ensureVoiceEnv(deps, script, "uv"), /CPU voice packages are not available for win32-arm64/);
});
