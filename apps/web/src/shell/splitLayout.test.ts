import assert from "node:assert/strict";
import { test } from "node:test";
import { addPane, navigatePanes, removePane } from "./splitLayout.ts";

test("a single chat grows to two and three without replacing the existing conversations", () => {
  const one = navigatePanes([], undefined, "chat-a");
  const two = addPane(one, "chat-b");
  const three = addPane(two, "chat-c");
  assert.deepEqual(one, ["chat-a"]);
  assert.deepEqual(two, ["chat-a", "chat-b"]);
  assert.deepEqual(three, ["chat-a", "chat-b", "chat-c"]);
  assert.deepEqual(addPane(three, "chat-d"), three);
  assert.deepEqual(addPane(two, "chat-a"), two);
});

test("navigation replaces only the focused conversation and selecting an open one never duplicates it", () => {
  const panes = ["chat-a", "chat-b", "chat-c"];
  assert.deepEqual(navigatePanes(panes, "chat-b", "chat-d"), ["chat-a", "chat-d", "chat-c"]);
  assert.deepEqual(navigatePanes(panes, "chat-b", "chat-a"), panes);
  assert.deepEqual(navigatePanes(panes, "chat-b", undefined), []);
});

test("closing the first or middle pane leaves the other conversations in order and keeps the last one", () => {
  const panes = ["chat-a", "chat-b", "chat-c"];
  assert.deepEqual(removePane(panes, "chat-b"), ["chat-a", "chat-c"]);
  const two = removePane(panes, "chat-a");
  const one = removePane(two, "chat-c");
  assert.deepEqual(two, ["chat-b", "chat-c"]);
  assert.deepEqual(one, ["chat-b"]);
  assert.deepEqual(removePane(one, "chat-b"), one);
});
