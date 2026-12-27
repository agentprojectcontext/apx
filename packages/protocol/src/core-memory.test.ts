import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_MEMORY_ENV, dropCoreMemoryEnv } from "./core-memory.ts";

test("the core's memory settings do not reach what it runs, and the owner's own do", () => {
  const env: NodeJS.ProcessEnv = { ...CORE_MEMORY_ENV, PATH: "/usr/bin" };
  dropCoreMemoryEnv(env);
  assert.deepEqual(env, { PATH: "/usr/bin" });

  const own: NodeJS.ProcessEnv = { MALLOC_ARENA_MAX: "8" };
  dropCoreMemoryEnv(own);
  assert.deepEqual(own, { MALLOC_ARENA_MAX: "8" });
});
