import assert from "node:assert/strict";
import { test } from "node:test";
import { joinLines, linkedFile, linkFiles } from "./skillLinks.ts";

const FILES = ["reference/ios.md", "reference/styles/mono.md", "scripts/run.sh"];
const opened = (text: string, from = "SKILL.md") => {
  const href = /\]\(([^)]+)\)/.exec(linkFiles(text, from, FILES))?.[1] ?? "";
  return linkedFile(href) ?? href;
};

test("a link to one of the skill's files opens it, from wherever it is written", () => {
  assert.equal(opened("Read [iOS](reference/ios.md)."), "reference/ios.md");
  assert.equal(opened("[iOS](./reference/ios.md#top)"), "reference/ios.md");
  assert.equal(opened("[mono](styles/mono.md)", "reference/ios.md"), "reference/styles/mono.md");
  assert.equal(opened("[back](../../SKILL.md)", "reference/styles/mono.md"), "SKILL.md");
  assert.equal(opened("[`run`](scripts/run.sh)"), "scripts/run.sh");
});

test("other links, files the skill does not have and code stay as written", () => {
  for (const text of [
    "[site](https://example.com/reference/ios.md)",
    "[out](../../../secret.md)",
    "[gone](reference/gone.md)",
    "[part](#top)",
    "`[iOS](reference/ios.md)`",
    "```\n[iOS](reference/ios.md)\n```",
  ])
    assert.equal(linkFiles(text, "SKILL.md", FILES), text);
  assert.equal(linkedFile("https://example.com"), undefined);
});

test("a paragraph or list item written in short lines reads as one; what starts something of its own stays apart", () => {
  assert.equal(
    joinLines("# Title\nOne idea\nper line.\n\n- first, which\n  goes on\n- second\n  1. inner\n     too\nend"),
    "# Title\nOne idea per line.\n\n- first, which goes on\n- second\n  1. inner too end",
  );
  for (const same of [
    "```sh\nls\npwd\n```\ntext",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "> quoted\n> twice",
    "kept  \nbroken",
    "Title\n---\ntext",
    "text\n\n    ls\n    pwd",
  ])
    assert.equal(joinLines(same), same);
});
