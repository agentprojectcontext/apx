import assert from "node:assert/strict";
import { test } from "node:test";
import { inboxTabsOf } from "../data/prefs.ts";
import { movedTabs, nudged } from "./tabOrder.ts";

test("the saved order of the Inbox's tabs is kept, without what it does not know and with every tab", () => {
  assert.deepEqual(inboxTabsOf(undefined), ["chats", "channels", "routines", "tasks"]);
  assert.deepEqual(inboxTabsOf(["tasks", "chats", "old", "tasks"]), ["tasks", "chats", "channels", "routines"]);
});

test("moving the tabs in sight leaves the ones a project does not show where they were", () => {
  assert.deepEqual(movedTabs(["chats", "tasks", "channels", "routines"], ["routines", "chats"]), [
    "routines",
    "tasks",
    "channels",
    "chats",
  ]);
});

test("a tab moves one place at a time and stops at the ends", () => {
  assert.deepEqual(nudged(["chats", "channels", "tasks"], "tasks", -1), ["chats", "tasks", "channels"]);
  assert.deepEqual(nudged(["chats", "channels", "tasks"], "tasks", 1), ["chats", "channels", "tasks"]);
  assert.deepEqual(nudged(["chats", "channels", "tasks"], "chats", -1), ["chats", "channels", "tasks"]);
});
