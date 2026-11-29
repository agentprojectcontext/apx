import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

for (const [name, pattern] of [
  ["spoken call openings and deterministic goodbyes use the selected lines", "call_lines_test.py"],
  ["spoken questions resume only after a complete question and an accepted answer", "call_questions_test.py"],
] as const) {
  test(name, () => {
    const cwd = fileURLToPath(new URL("../voice/", import.meta.url));
    const python = process.platform === "win32" ? "python" : "python3";
    const result = spawnSync(python, ["-m", "unittest", "discover", "-s", ".", "-p", pattern], {
      cwd,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
}
