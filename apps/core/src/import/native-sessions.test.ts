import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { nativeSessions } from "./native-sessions.ts";

const line = (o: object) => `${JSON.stringify(o)}\n`;
const transcript = (prompt: string) =>
  line({ type: "user", cwd: "/work/acme", message: { content: prompt } }) +
  line({ type: "assistant", message: { content: [{ type: "text", text: "ok" }] } });

// Phones and panels list these on every reload: re-reading every transcript each time froze the core for seconds.
test("listing Claude sessions again reads only the transcripts that changed", async () => {
  await using home = tempDir();
  const folder = path.join(home.path, "projects", "-work-acme");
  fs.mkdirSync(folder, { recursive: true });
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(folder, `s${i}.jsonl`), transcript(`task ${i}`));
  const homes = { claude: home.path, codex: path.join(home.path, "codex") };

  const first = nativeSessions(homes, "claude", 10);
  assert.equal(first.length, 5);

  const opened = mock.method(fs, "openSync");
  try {
    const again = nativeSessions(homes, "claude", 10);
    assert.deepEqual(again, first);
    assert.equal(opened.mock.callCount(), 0, "unchanged transcripts are not opened again");

    const changed = path.join(folder, "s2.jsonl");
    fs.writeFileSync(changed, transcript("renamed task"));
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(changed, later, later);
    const after = nativeSessions(homes, "claude", 10);
    assert.equal(after.find((s) => s.id === "s2")?.title, "renamed task");
    assert.equal(after[0]?.id, "s2");
    assert.ok(opened.mock.callCount() <= 2, "only the changed transcript is read");
  } finally {
    opened.mock.restore();
  }
});
