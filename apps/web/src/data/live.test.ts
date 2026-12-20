import assert from "node:assert/strict";
import { test } from "node:test";
import { refreshWhileLive } from "./refreshWhileLive.ts";

test("disconnect stops waiting for the initial list and skips stale history", async () => {
  const held = Promise.withResolvers<void>();
  let reads = 0;
  const result = refreshWhileLive(
    Promise.resolve(),
    () => held.promise,
    async () => {
      reads++;
    },
  );
  assert.equal(await result, false);
  held.resolve();
  await held.promise;
  assert.equal(reads, 0);
});

test("live panel still loads both layers", async () => {
  const order: string[] = [];
  const result = await refreshWhileLive(
    new Promise<void>(() => {}),
    async () => {
      order.push("list");
    },
    async () => {
      order.push("history");
    },
  );
  assert.equal(result, true);
  assert.deepEqual(order, ["list", "history"]);
});
