import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "../../../core/src/testkit/platform.ts";

test("partial Mach body errors release received send rights and out-of-line memory", {
  skip: process.platform !== "darwin",
}, async () => {
  await using dir = tempDir("apx-shim-receive-");
  const probe = path.join(dir.path, "probe");
  execFileSync(
    "clang",
    [
      "-fobjc-arc",
      "-fmodules",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-framework",
      "AppKit",
      fileURLToPath(new URL("transport-probe.m", import.meta.url)),
      "-o",
      probe,
    ],
    { timeout: 60000 },
  );
  const result = JSON.parse(execFileSync(probe, ["--cleanup"], { encoding: "utf8", timeout: 10000 }));
  assert.deepEqual(result, { partialReceiveResourcesReleased: true });
});
