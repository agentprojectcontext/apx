import assert from "node:assert/strict";
import { test } from "node:test";
import { createLogGate } from "./log-gate.ts";

test("a repeated key is let through once per window, with the count held back", () => {
  let at = 1_000_000;
  const gate = createLogGate(60_000, () => at);
  assert.deepEqual(gate("a"), { log: true, held: 0 });
  assert.deepEqual(gate("a"), { log: false, held: 0 });
  assert.deepEqual(gate("b"), { log: true, held: 0 });
  gate("a");
  at += 60_000;
  assert.deepEqual(gate("a"), { log: true, held: 2 });
  assert.deepEqual(gate("a"), { log: false, held: 0 });
});
