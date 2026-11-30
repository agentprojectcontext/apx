import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { type TestContext, test } from "node:test";
import { manualTimers, tempDir, waitFor } from "../testkit/platform.ts";
import type { VoicePart } from "./voice-engine.ts";
import { createVoiceInstaller } from "./voice-install.ts";

function fixture(t: TestContext) {
  const tmp = tempDir();
  const timers = manualTimers();
  const children: { part: string; child: EventEmitter; finish(code?: number): void; killed: boolean }[] = [];
  let tier: "light" | "full" = "light";
  let notices = 0;
  const marker = (current: string, part: VoicePart) => path.join(tmp.path, current, `${part}.json`);
  const valid = (part: VoicePart) => {
    try {
      return JSON.parse(fs.readFileSync(marker(tier, part), "utf8")).rev === 2;
    } catch {
      return false;
    }
  };
  const installed = (part: VoicePart = "all") => valid("all") || valid(part);
  const installer = createVoiceInstaller({
    machine: () => ({ tier, memory_gb: 4 }),
    installed,
    marker,
    scriptFor: (part) => `/voice/${part}.py`,
    pythonFor: async () => "/env/bin/python",
    env: () => ({}),
    logTo: () => () => "download failed",
    revision: 2,
    timers,
    log: { info() {}, warn() {}, error() {} },
    onInstalled: () => {
      notices++;
    },
    spawn: ((_bin: string, args: string[]) => {
      const streams = { stdout: new PassThrough(), stderr: new PassThrough() };
      const entry = {
        part: args.at(-1) ?? "",
        child: new EventEmitter(),
        killed: false,
        finish(code = 0) {
          streams.stdout.end();
          streams.stderr.end();
          entry.child.emit("exit", code);
          entry.child.emit("close", code);
        },
      };
      Object.assign(entry.child, streams, {
        kill() {
          entry.killed = true;
          entry.finish(1);
          return true;
        },
      });
      children.push(entry);
      return entry.child;
    }) as unknown as typeof import("node:child_process").spawn,
  });
  t.after(() => {
    installer.close();
    tmp.remove();
  });
  return {
    installer,
    children,
    timers,
    marker,
    installed,
    root: tmp.path,
    notices: () => notices,
    setTier: (next: typeof tier) => {
      tier = next;
    },
  };
}

test("distinct capability requests queue in order and duplicates do not spawn twice", async (t) => {
  const f = fixture(t);
  f.installer.start("mouth");
  f.installer.start("ears");
  f.installer.start("mouth");
  f.installer.start("ears");
  f.installer.start("all");
  await waitFor(() => f.children.length === 1, "speech child");
  assert.equal(f.children[0]?.part, "mouth");
  assert.equal(f.installed(), false);
  f.children[0]?.finish();
  await waitFor(() => f.children.length === 2, "hearing child");
  assert.equal(f.children[1]?.part, "ears");
  assert.equal(f.installer.state()?.part, "ears");
  f.children[1]?.finish();
  await waitFor(() => f.children.length === 3, "calls child");
  assert.equal(f.children[2]?.part, "all");
  f.children[2]?.finish();
  await waitFor(() => f.installed(), "full marker");
  assert.equal(f.notices(), 3);
  assert.equal(f.installer.state(), undefined);
  assert.deepEqual(fs.readdirSync(path.join(f.root, "light")).sort(), ["all.json", "ears.json", "mouth.json"]);
});

test("part-specific waiters coalesce without requesting full-call dependencies", async (t) => {
  const f = fixture(t);
  const signal = new AbortController().signal;
  const speech = f.installer.whenInstalled(signal, "mouth");
  const duplicate = f.installer.whenInstalled(signal, "mouth");
  const hearing = f.installer.whenInstalled(signal, "ears");
  await waitFor(() => f.children.length === 1, "speech child");
  assert.equal(f.children[0]?.part, "mouth");
  f.children[0]?.finish();
  await Promise.all([speech, duplicate]);
  await waitFor(() => f.children.length === 2, "hearing child");
  assert.equal(f.children[1]?.part, "ears");
  f.children[1]?.finish();
  await hearing;
  assert.equal(f.installed("mouth"), true);
  assert.equal(f.installed("ears"), true);
  assert.equal(f.installed("all"), false);
});

test("marker rename failure is caught, leaves no temporary marker and can be retried", async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.marker("light", "all"), { recursive: true });
  const waiting = assert.rejects(f.installer.whenInstalled(new AbortController().signal), /EISDIR|EPERM|EACCES/);
  await waitFor(() => f.children.length === 1, "first download");
  f.children[0]?.finish();
  await waiting;
  assert.equal(f.installer.state()?.state, "failed");
  assert.equal(f.installed(), false);
  assert.equal(f.notices(), 0);
  assert.deepEqual(fs.readdirSync(path.join(f.root, "light")), ["all.json"]);
  fs.rmdirSync(f.marker("light", "all"));
  f.installer.start("all");
  const retried = f.installer.whenInstalled(new AbortController().signal);
  await waitFor(() => f.children.length === 2, "retry download");
  f.children[1]?.finish();
  await retried;
  assert.equal(f.installed(), true);
  assert.equal(f.notices(), 1);
});

test("whenInstalled queues calls behind speech and an unrelated hearing failure does not fail its waiter", async (t) => {
  const f = fixture(t);
  f.installer.start("mouth");
  f.installer.start("ears");
  const waiting = f.installer.whenInstalled(new AbortController().signal);
  await waitFor(() => f.children.length === 1, "speech child");
  f.children[0]?.finish();
  await waitFor(() => f.children.length === 2, "hearing child");
  f.children[1]?.finish(1);
  await waitFor(() => f.children.length === 3, "calls after failed hearing");
  assert.equal(f.children[2]?.part, "all");
  f.children[2]?.finish();
  await waiting;
  assert.equal(f.installed(), true);
});

test("aborting one full-install waiter does not cancel another waiter or duplicate its shared child", async (t) => {
  const f = fixture(t);
  const cancel = new AbortController();
  const aborted = assert.rejects(f.installer.whenInstalled(cancel.signal), /canceled/);
  const waiting = f.installer.whenInstalled(new AbortController().signal);
  await waitFor(() => f.children.length === 1, "shared child");
  cancel.abort(new Error("canceled"));
  await aborted;
  assert.equal(f.children[0]?.killed, false);
  f.children[0]?.finish();
  await waiting;
  assert.equal(f.children.length, 1);
});

test("download deadlines use injected timers, fail the waiter and remain explicitly retryable", async (t) => {
  const f = fixture(t);
  const failed = assert.rejects(f.installer.whenInstalled(new AbortController().signal), /timed out/);
  await waitFor(() => f.children.length === 1, "download child");
  f.timers.tick(15 * 60_000);
  await failed;
  assert.equal(f.children[0]?.killed, true);
  assert.equal(f.timers.pending(), 0);
  f.installer.start();
  const retried = f.installer.whenInstalled(new AbortController().signal);
  await waitFor(() => f.children.length === 2, "retry child");
  f.children[1]?.finish();
  await retried;
});

test("full readiness skips covered queued capabilities and closing wakes waiters without publishing readiness", async (t) => {
  const f = fixture(t);
  const waiting = f.installer.whenInstalled(new AbortController().signal);
  f.installer.start("ears");
  f.installer.start("mouth");
  await waitFor(() => f.children.length === 1, "full child");
  f.children[0]?.finish();
  await waiting;
  assert.equal(f.children.length, 1, "full installation covers the two queued capabilities");
  assert.equal(f.timers.pending(), 0);

  f.setTier("full");
  const canceled = assert.rejects(f.installer.whenInstalled(new AbortController().signal), /closed/);
  await waitFor(() => f.children.length === 2, "new tier child");
  f.installer.close();
  await canceled;
  assert.equal(f.children[1]?.killed, true);
  assert.equal(f.installed(), false);
  assert.equal(f.notices(), 1);
});

test("a model-tier change queues the newly required models rather than marking the wrong tier ready", async (t) => {
  const f = fixture(t);
  const waiting = f.installer.whenInstalled(new AbortController().signal);
  await waitFor(() => f.children.length === 1, "light child");
  f.setTier("full");
  f.children[0]?.finish();
  await waitFor(() => f.children.length === 2, "full child");
  assert.equal(f.installed(), false);
  f.children[1]?.finish();
  await waiting;
  assert.equal(f.installed(), true);
  assert.equal(f.notices(), 2);
});
