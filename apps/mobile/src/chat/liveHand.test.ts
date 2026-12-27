import assert from "node:assert/strict";
import { test } from "node:test";
import { pointOn, typed } from "./liveHand.ts";

test("a touch lands where the page shows it, and nowhere outside the picture", () => {
  const page = { width: 400, height: 800 };
  assert.deepEqual(pointOn({ width: 200, height: 400 }, page, { x: 100, y: 100 }), { x: 0.5, y: 0.25 });
  assert.deepEqual(pointOn({ width: 400, height: 400 }, page, { x: 200, y: 200 }), { x: 0.5, y: 0.5 });
  assert.equal(pointOn({ width: 400, height: 400 }, page, { x: 10, y: 200 }), undefined);
  assert.equal(pointOn({ width: 0, height: 0 }, page, { x: 1, y: 1 }), undefined);
});

test("typing sends only what changed, also when the keyboard corrects a word", () => {
  assert.deepEqual(typed("ho", "hola"), [{ type: "text", text: "la" }]);
  assert.equal(typed("hola", "hol").filter((e) => e.type === "key" && e.action === "down").length, 1);
  const fixed = typed("cafe", "café");
  assert.equal(fixed.length, 3);
  assert.deepEqual(fixed.at(-1), { type: "text", text: "é" });
  assert.deepEqual(typed("a", "a"), []);
});
