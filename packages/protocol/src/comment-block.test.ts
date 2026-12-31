import assert from "node:assert/strict";
import { test } from "node:test";
import { commentText, receivedComment } from "./comment-block.ts";

test("a comment reads back as it was kept, and other words are not one", () => {
  const plain = { kind: "Reel", post: "911", id: "11", body: "hello\n[Reel 1 · #2]" };
  const full = { ...plain, parent: "10", link: "https://www.instagram.com/reel/Pabc/" };
  assert.deepEqual(receivedComment(commentText(plain)), plain);
  assert.deepEqual(receivedComment(commentText(full)), full);
  for (const other of ["hello", "[Reel 911]\nhello", "[subject: Reel 911 · #11]\nhello", "say [Reel 911 · #11]\nhello"])
    assert.equal(receivedComment(other), undefined);
});
