import assert from "node:assert/strict";
import { test } from "node:test";
import { filePage } from "./file-page.ts";

test("file pages keep offsets, empty trailing lines and per-line truncation", () => {
  assert.deepEqual(filePage(Buffer.from("one\ntwo\n"), 2, 2), { text: "two\n", total: 3, shown: 2, truncated: false });
  assert.deepEqual(filePage(Buffer.from("one\ntwo"), 20, 2), { text: "", total: 2, shown: 0, truncated: false });
  assert.equal(filePage(Buffer.from("x".repeat(3000)), 1, 1).text, `${"x".repeat(2000)}…`);
  assert.equal(filePage(Buffer.from("é".repeat(1000)), 1, 1).text, "é".repeat(1000));
});

test("a many-line file is counted without expanding it and a selected page has a byte budget", () => {
  const many = Buffer.alloc(20 * 1024 * 1024, 10);
  const page = filePage(many, 10_000_000, 2);
  assert.equal(page.total, many.length + 1);
  assert.equal(page.text, "\n");
  const long = filePage(Buffer.from(`${"x".repeat(2000)}\n`.repeat(2000)), 1, 2000);
  assert.equal(long.total, 2001);
  assert.equal(long.truncated, true);
  assert.ok(long.shown < 2000);
  assert.ok(Buffer.byteLength(long.text) < 129_000);
  assert.match(long.text, /Selected lines truncated/);
});
