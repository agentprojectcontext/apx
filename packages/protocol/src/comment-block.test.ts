import assert from "node:assert/strict";
import { test } from "node:test";
import { commentText, commentTree, receivedComment } from "./comment-block.ts";

test("a comment reads back as it was kept, and other words are not one", () => {
  const plain = { kind: "Reel", post: "911", id: "11", body: "hello\n[Reel 1 · #2]" };
  const full = { ...plain, parent: "10", link: "https://www.instagram.com/reel/Pabc/" };
  assert.deepEqual(receivedComment(commentText(plain)), plain);
  assert.deepEqual(receivedComment(commentText(full)), full);
  for (const other of ["hello", "[Reel 911]\nhello", "[subject: Reel 911 · #11]\nhello", "say [Reel 911 · #11]\nhello"])
    assert.equal(receivedComment(other), undefined);
});

test("answers hang from the comment they are under, also an answer to an answer", () => {
  const c = (id: string, parent?: string) => ({
    id: `m${id}`,
    text: commentText({ kind: "Reel", post: "9", id, parent, body: id }),
  });
  const { first, under } = commentTree(
    [c("1"), c("2", "1"), c("3"), c("4", "2"), c("5", "77"), { id: "x", text: "plain" }],
    (m) => m.text,
  );
  assert.deepEqual(
    first.map((m) => m.id),
    ["m1", "m3", "m5", "x"],
  );
  assert.deepEqual(
    under.get("m1")?.map((m) => m.id),
    ["m2", "m4"],
  );
});
