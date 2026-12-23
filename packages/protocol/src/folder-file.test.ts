import assert from "node:assert/strict";
import { test } from "node:test";
import { folderFile } from "./folder-file.ts";

test("a project's file is named by what it is to its owner, whichever system listed it", () => {
  assert.deepEqual(folderFile("agents/sales.md"), { is: "agent", name: "sales" });
  assert.deepEqual(folderFile("agents\\sales.md"), { is: "agent", name: "sales" });
  assert.deepEqual(folderFile("project.json"), { is: "settings" });
  assert.deepEqual(folderFile("memory.md"), { is: "memory" });
  assert.deepEqual(folderFile("skills/quote/SKILL.md"), { is: "file" });
});
