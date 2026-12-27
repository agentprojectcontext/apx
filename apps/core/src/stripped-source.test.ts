import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { strippedSource } from "./stripped-source.ts";
import { tempDir } from "./testkit/platform.ts";

test("a file is stripped once, again when it changes, and a copy cut short is not used", async () => {
  await using temp = tempDir();
  const dir = temp.path;
  const cache = path.join(dir, "cache");
  const file = path.join(dir, "a.ts");
  let strips = 0;
  const strip = (code: string) => {
    strips++;
    return code.replace(": number", "        ");
  };
  fs.writeFileSync(file, "export const día: number = 1; // → ñ\n");
  const js = "export const día         = 1; // → ñ\n";
  assert.equal(strippedSource(cache, file, strip), js);
  assert.equal(strippedSource(cache, file, strip), js);
  assert.equal(strips, 1);

  fs.writeFileSync(file, "export const b: number = 2;\n");
  assert.equal(strippedSource(cache, file, strip), "export const b         = 2;\n");
  assert.equal(strips, 2);
  const [kept, ...others] = fs.readdirSync(cache);
  assert.deepEqual(others, [], "one copy per file, and no partial one");

  fs.writeFileSync(path.join(cache, kept ?? ""), "//v24");
  assert.equal(strippedSource(cache, file, strip), "export const b         = 2;\n");
  assert.equal(strips, 3);
});

test("a cache that cannot be written still gives the code", async () => {
  await using temp = tempDir();
  const dir = temp.path;
  const file = path.join(dir, "a.ts");
  fs.writeFileSync(file, "export const a = 1;\n");
  fs.writeFileSync(path.join(dir, "cache"), "a file where the folder should go");
  assert.equal(
    strippedSource(path.join(dir, "cache"), file, (s) => s),
    "export const a = 1;\n",
  );
});

test("modules imported and required after the hook load through it, with their lines in place", async () => {
  await using temp = tempDir();
  const dir = temp.path;
  const cache = path.join(dir, "cache");
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, "one.ts"), "type A = string;\nexport const one: A = 'one';\n");
  fs.writeFileSync(
    path.join(dir, "two.ts"),
    "interface B {\n  b: string;\n}\nexport const two = (b: B) => new Error(b.b).stack;\n",
  );
  const main = path.join(dir, "main.mjs");
  const hook = pathToFileURL(path.join(import.meta.dirname, "stripped-source.ts")).href;
  fs.writeFileSync(
    main,
    `import { createRequire } from "node:module";
import { keepStrippedSource } from ${JSON.stringify(hook)};
keepStrippedSource(${JSON.stringify(cache)});
const { one } = await import("./one.ts");
const { two } = createRequire(import.meta.url)("./two.ts");
console.log(one + "|" + /two\\.ts:4:/.test(two({ b: "x" })));
`,
  );
  // Twice: once stripping, once from the copies.
  for (let i = 0; i < 2; i++)
    assert.equal(execFileSync(process.execPath, ["--no-warnings", main], { encoding: "utf8" }).trim(), "one|true");
  assert.equal(fs.readdirSync(cache).length, 1);
  assert.equal(fs.readdirSync(path.join(cache, "stripped")).length, 2);
});
