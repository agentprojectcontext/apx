import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { follow, snippetOf, type TurnEnd } from "./transcript.ts";

const ended: TurnEnd = (l) =>
  l.type === "cut" ? "stopped" : typeof l.answer === "string" ? { answer: l.answer } : undefined;

test("a message is known again by a stretch that JSON writes as it is", () => {
  assert.equal(snippetOf('Say "hi"\nto the whole team at noon'), "to the whole team at noon");
  assert.equal(snippetOf("x".repeat(300)).length, 80);
});

test("its answer is the one of the turn it landed in, not of the turn it waited for", async () => {
  await using dir = tempDir("apx-follow-");
  const file = path.join(dir.path, "s.jsonl");
  const add = (o: object) => fs.appendFileSync(file, `${JSON.stringify(o)}\n`);
  add({ answer: "an old answer to: count the shelves" });
  const heard = follow(file, "count the shelves", ended);
  assert.equal(heard().state, "waiting", "what was there before is not read");
  add({ type: "queue-operation", content: "count the shelves" });
  assert.equal(heard().state, "taken");
  add({ answer: "the turn it was busy with" });
  assert.equal(heard().state, "taken");
  add({ type: "user", content: "count the shelves" });
  assert.equal(heard().state, "taken");
  // A line the program is still writing is read once it is whole.
  fs.appendFileSync(file, '{"answer":"fo');
  assert.equal(heard().state, "taken");
  fs.appendFileSync(file, 'ur"}\n');
  assert.deepEqual(heard(), { state: "answered", text: "four" });
});

test("a turn cut in its own program is said to be cut", async () => {
  await using dir = tempDir("apx-follow-");
  const file = path.join(dir.path, "s.jsonl");
  const heard = follow(file, "count the shelves", ended);
  fs.writeFileSync(file, '{"type":"user","content":"count the shelves"}\n{"type":"cut"}\n');
  assert.deepEqual(heard(), { state: "stopped" });
});
