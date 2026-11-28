import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

for (const [prefix, example] of [
  ["", "{name} MCP · published by APX"],
  ["es/", "MCP de {name} · publicado por APX"],
]) {
  test(`MCP provider attribution renders as a literal example in ${prefix || "English"}`, async () => {
    const page = new URL(`../dist/${prefix}docs/extend/extensions/index.html`, import.meta.url);
    const html = await readFile(page, "utf8");
    assert.ok(html.includes(`>${example}</code>`), "the provider placeholder is text, not an MDX expression");
  });
}
