import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "../../../core/src/testkit/platform.ts";

async function checkMachCleanup() {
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
}

if (process.platform === "darwin") {
  test("partial Mach body errors release received send rights and out-of-line memory", checkMachCleanup);
} else {
  process.stdout.write("Mach receive probe: unsupported (requires the macOS kernel and Xcode tools)\n");
}
