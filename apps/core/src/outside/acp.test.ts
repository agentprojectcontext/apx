import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { createOutside } from "./index.ts";

const FAKE = path.join(import.meta.dirname, "../harness/acp/fake-agent.test-support.mjs");

test("an ACP agent the owner added lists its own sessions and says what was said in them", async () => {
  await using dir = tempDir("apx-acp-list-");
  const outside = createOutside({
    homes: { claude: path.join(dir.path, "claude"), codex: path.join(dir.path, "codex") },
    home: dir.path,
    acp: () => [{ id: "shelf", label: "Shelf Coder", command: process.execPath, args: [FAKE] }],
    binary: async (name) => name,
  });
  assert.deepEqual(outside.engines(), ["claude", "codex", "acp:shelf"]);
  const program = outside.program("acp:shelf");
  const [session] = (await program?.list(10)) ?? [];
  assert.equal(session?.title, "Count the shelves");
  assert.deepEqual(session && (await program?.turns(session, 10)), [
    { role: "user", text: "How many shelves?" },
    { role: "assistant", text: "There are four." },
  ]);
  assert.equal(outside.program("acp:unknown"), undefined);
});
