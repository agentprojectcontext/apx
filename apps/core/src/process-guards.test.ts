import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { guardProcess } from "./process-guards.ts";

const setup = (close: () => Promise<void> | undefined) => {
  const proc = new EventEmitter();
  const lines: string[] = [];
  const exits: number[] = [];
  guardProcess({
    proc,
    log: { error: (f, msg) => lines.push(`${msg}: ${String(f.err)}`) },
    close,
    exit: (c) => exits.push(c),
  });
  return { proc, lines, exits };
};

test("a rejection nothing handled is logged and the core keeps running", () => {
  const { proc, lines, exits } = setup(() => Promise.resolve());
  proc.emit("unhandledRejection", new TypeError("Cannot read properties of undefined (reading 'id')"));
  assert.deepEqual(lines, [
    "a promise failed and nothing handled it: Cannot read properties of undefined (reading 'id')",
  ]);
  assert.deepEqual(exits, []);
});

test("an exception nothing caught is logged, the core closes, then the process exits with 1, once", async () => {
  let closed = 0;
  const { proc, lines, exits } = setup(async () => {
    closed++;
  });
  proc.emit("uncaughtException", new Error("boom"));
  proc.emit("uncaughtException", new Error("again while closing"));
  await new Promise((r) => setImmediate(r));
  assert.equal(closed, 1);
  assert.deepEqual(exits, [1]);
  assert.equal(lines.length, 2);
});

test("an exception before the core is up, or a close that throws, still exits", () => {
  assert.deepEqual(setup(() => undefined).exits, []);
  const early = setup(() => undefined);
  early.proc.emit("uncaughtException", new Error("at boot"));
  assert.deepEqual(early.exits, [1]);
  const broken = setup(() => {
    throw new Error("close failed");
  });
  broken.proc.emit("uncaughtException", new Error("boom"));
  assert.deepEqual(broken.exits, [1]);
});
