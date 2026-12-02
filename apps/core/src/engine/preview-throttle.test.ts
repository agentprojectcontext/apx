import assert from "node:assert/strict";
import { test } from "node:test";
import { manualTimers } from "../testkit/platform.ts";
import { PREVIEW_GAP_MS, previewThrottle } from "./preview-throttle.ts";

function setup() {
  const timers = manualTimers();
  const written: [string, string][] = [];
  const previews = previewThrottle((thread, text) => written.push([thread, text]), timers);
  return { timers, written, previews };
}

test("a chat's preview is written at once, then at most once per gap with the latest words", () => {
  const { timers, written, previews } = setup();
  previews.set("t1", "Hello");
  assert.deepEqual(written, [["t1", "Hello"]]);
  for (const words of ["Hello there", "Hello there, how", "Hello there, how are you?"]) previews.set("t1", words);
  assert.equal(written.length, 1, "held back inside the gap");
  timers.tick(PREVIEW_GAP_MS);
  assert.deepEqual(written.at(-1), ["t1", "Hello there, how are you?"]);
  assert.equal(written.length, 2);
  timers.tick(PREVIEW_GAP_MS * 4);
  assert.equal(written.length, 2, "nothing new, nothing written");
});

test("the same words are never written twice, and other chats keep their own pace", () => {
  const { timers, written, previews } = setup();
  previews.set("t1", "Same");
  previews.set("t1", "Same");
  previews.set("t2", "Other chat");
  assert.deepEqual(written, [
    ["t1", "Same"],
    ["t2", "Other chat"],
  ]);
  timers.tick(PREVIEW_GAP_MS * 2);
  previews.set("t1", "Same");
  assert.equal(written.length, 2);
  previews.set("t1", "Changed");
  assert.deepEqual(written.at(-1), ["t1", "Changed"], "after the gap a change goes at once");
});

test("flush writes what is held back when the call ends", () => {
  const { timers, written, previews } = setup();
  previews.set("t1", "First");
  previews.set("t1", "Last words");
  previews.flush("t1");
  assert.deepEqual(written.at(-1), ["t1", "Last words"]);
  assert.equal(timers.pending(), 0);
  timers.tick(PREVIEW_GAP_MS);
  assert.equal(written.length, 2);
});
