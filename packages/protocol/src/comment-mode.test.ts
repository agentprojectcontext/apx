import assert from "node:assert/strict";
import { test } from "node:test";
import { commentsOf, withComments } from "./comment-mode.ts";
import { ChannelRooms } from "./domain-channels.ts";

const rooms = (mode: "mention" | "read") =>
  ChannelRooms.parse({
    rooms: [
      { id: "comments", mode },
      { id: "messages", mode: "read" },
    ],
  });

test("a comment is always for the account: only being told to keep them leaves them unanswered", () => {
  assert.equal(commentsOf(rooms("mention")), "ask");
  assert.equal(commentsOf(rooms("read")), "keep");
  assert.equal(commentsOf(undefined), undefined);
});

test("each choice reads back as itself, and the other places stay as they were", () => {
  for (const how of ["ask", "alone", "keep"] as const) {
    const next = withComments(withComments(rooms("mention"), "alone"), how);
    assert.equal(commentsOf(next), how);
    assert.equal(next.rooms.find((r) => r.id === "messages")?.mode, "read");
  }
  assert.equal(commentsOf(withComments(ChannelRooms.parse({ rooms: [] }), "ask")), "ask");
});
