import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import test from "node:test";

const app = resolve(import.meta.dirname, "..");
const config: { watchFolders: string[] } = createRequire(import.meta.url)("../metro.config.js");

// The bundler only sees the folders it is told to: a file read from any other one fails when the app is built, and
// nothing before that says so.
test("every file the app takes from the rest of the repository is in a folder its bundler sees", () => {
  const outside = new Set<string>();
  for (const file of readdirSync(join(app, "src"), { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
    const path = join(app, "src", file);
    for (const [, from = ""] of readFileSync(path, "utf8").matchAll(/["'](\.\.?\/[^"'\n]+)["']/g)) {
      const target = resolve(dirname(path), from);
      if (!target.startsWith(app + sep)) outside.add(target);
    }
  }
  assert.ok(outside.size > 0);
  const unseen = [...outside].filter((path) => !config.watchFolders.some((folder) => path.startsWith(folder + sep)));
  assert.deepEqual(unseen, []);
});
