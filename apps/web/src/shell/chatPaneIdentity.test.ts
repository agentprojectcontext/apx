import assert from "node:assert/strict";
import { test } from "node:test";
import { activeChatPane, paneNavigation, paneRoutine, routinePane } from "./chatPaneIdentity.ts";
import { addPane, navigatePanes } from "./splitLayout.ts";

test("routine panes retain their aggregate identity while navigating beside threads", () => {
  const routine = routinePane("daily-check");
  assert.equal(paneRoutine(routine), "daily-check");
  assert.equal(paneRoutine("thread-one"), undefined);
  assert.equal(activeChatPane({ threadId: undefined, routineId: "daily-check" }), routine);
  assert.deepEqual(paneNavigation(routine), { threadId: undefined, routineId: "daily-check", contactId: undefined });
  assert.deepEqual(paneNavigation("thread-one"), {
    threadId: "thread-one",
    routineId: undefined,
    contactId: undefined,
  });
  const panes = addPane(["thread-one"], routine);
  assert.deepEqual(navigatePanes(panes, routine, "thread-one"), panes);
  assert.deepEqual(navigatePanes(panes, routine, "thread-two"), ["thread-one", "thread-two"]);
  assert.deepEqual(addPane(panes, routine), panes);
});
