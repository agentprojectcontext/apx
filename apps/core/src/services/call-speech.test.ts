import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The first Python on PATH the voice code can run on (3.10: `contextlib.aclosing`). macOS's own 3.9 may come
 * first; the voice itself never runs on it, since uv makes its environment with a Python that fits (voice-env.ts).
 */
function suitablePython(): string {
  const suffix = process.platform === "win32" ? ".exe" : "";
  const names = ["python3", "python", ...[10, 11, 12, 13, 14, 15].map((minor) => `python3.${minor}`)];
  const old: string[] = [];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean))
    for (const name of names) {
      const file = path.join(dir, name + suffix);
      if (!fs.existsSync(file)) continue;
      const asked = spawnSync(file, ["-c", "import sys; print(sys.version_info >= (3, 10), sys.version.split()[0])"], {
        encoding: "utf8",
        timeout: 10_000,
      });
      const [ok, version] = (asked.stdout ?? "").trim().split(" ");
      if (ok === "True") return file;
      if (version) old.push(version);
    }
  assert.fail(`these tests need Python 3.10 or newer on PATH; found ${old.join(", ") || "none"}`);
}

for (const [name, pattern] of [
  ["spoken call openings and deterministic goodbyes use the selected lines", "call_lines_test.py"],
  ["spoken questions resume only after a complete question and an accepted answer", "call_questions_test.py"],
] as const) {
  test(name, () => {
    const cwd = fileURLToPath(new URL("../voice/", import.meta.url));
    const result = spawnSync(suitablePython(), ["-m", "unittest", "discover", "-s", ".", "-p", pattern], {
      cwd,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
}
