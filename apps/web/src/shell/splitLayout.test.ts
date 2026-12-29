import assert from "node:assert/strict";
import { test } from "node:test";
import {
  besideSpot,
  canPlace,
  type Divider,
  fits,
  insert,
  layout,
  leaves,
  MAX_WINDOWS,
  navigate,
  neighbour,
  parseSaved,
  place,
  remove,
  resize,
  type SplitNode,
  zoneAt,
} from "./splitLayout.ts";

const wide = { w: 1400, h: 900 };

test("windows go on every side of another, and in between two", () => {
  let tree: SplitNode = { id: "a" };
  tree = insert(tree, "a", "b", "right");
  tree = insert(tree, "a", "c", "right");
  assert.deepEqual(leaves(tree), ["a", "c", "b"]);
  assert.equal((tree as { dir: string }).dir, "row");
  tree = insert(tree, "c", "d", "bottom");
  tree = insert(tree, "c", "e", "top");
  assert.deepEqual(leaves(tree), ["a", "e", "c", "d", "b"]);
  const { boxes } = layout(tree, wide);
  assert.ok((boxes.get("e")?.y ?? 0) < (boxes.get("c")?.y ?? 0));
  assert.equal(boxes.get("e")?.x, boxes.get("c")?.x);
  tree = insert(tree, "a", "f", "left");
  assert.deepEqual(leaves(tree), ["f", "a", "e", "c", "d", "b"]);
});

test("closing a window gives its room back and leaves the others where they were", () => {
  let tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "bottom");
  tree = remove(tree, "b") as SplitNode;
  assert.deepEqual(leaves(tree), ["a", "c"]);
  assert.equal((tree as { dir: string }).dir, "row");
  assert.deepEqual(remove(remove(tree, "a"), "c"), undefined);
});

test("moving a window takes it out and puts it beside the target; on the middle the two trade places", () => {
  const tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "right");
  assert.deepEqual(leaves(place(tree, "c", "a", "left")), ["c", "a", "b"]);
  assert.deepEqual(leaves(place(tree, "a", "c", "center")), ["c", "b", "a"]);
  assert.deepEqual(leaves(place(tree, "d", "b", "center")), ["a", "d", "c"]);
  assert.deepEqual(place(tree, "b", "b", "right"), tree);
});

test("no more windows than the room keeps readable, and never more than the cap", () => {
  const laptop = { w: 760, h: 820 };
  let tree: SplitNode = { id: "a" };
  assert.ok(canPlace(tree, "b", "a", "right", laptop));
  tree = insert(tree, "a", "b", "right");
  assert.equal(canPlace(tree, "c", "a", "right", laptop), false, "a third column would be under the minimum");
  assert.ok(canPlace(tree, "c", "a", "bottom", laptop));
  assert.deepEqual(besideSpot(tree, "c", "a", laptop), { target: "a", side: "bottom" });
  tree = insert(insert(tree, "a", "c", "bottom"), "b", "d", "bottom");
  assert.equal(besideSpot(tree, "e", "a", laptop), undefined, "no room anywhere: the menu cannot offer it");
  assert.ok(canPlace(tree, "e", "a", "center", laptop), "replacing one is always possible");
  let many: SplitNode = { id: "w0" };
  for (let i = 1; i < MAX_WINDOWS; i++) many = insert(many, `w${i - 1}`, `w${i}`, i % 2 ? "right" : "bottom");
  assert.equal(canPlace(many, "x", "w0", "bottom", { w: 9000, h: 9000 }), false);
  assert.ok(fits(many, { w: 9000, h: 9000 }));
});

test("a divider moves only the two windows beside it and keeps both visible", () => {
  const tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "right");
  const moved = resize(tree, [], 0, 0.99);
  const sizes = (moved as { sizes: number[] }).sizes;
  assert.ok((sizes[1] ?? 0) > 0, "the shrunk window keeps a share");
  assert.equal(
    sizes[2],
    (tree as { sizes: number[]; dir: "row"; kids: SplitNode[] }).sizes[2],
    "the third window is untouched",
  );
  const { boxes, dividers } = layout(moved, wide);
  assert.equal(dividers.length, 2);
  assert.equal(
    [...boxes.values()].reduce((sum, r) => sum + r.w, 0) + dividers.length,
    wide.w,
    "boxes and dividers fill the width",
  );
});

test("navigation replaces only the focused window", () => {
  const tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "bottom");
  assert.deepEqual(leaves(navigate(tree, "b", "d")), ["a", "d", "c"]);
  assert.equal(navigate(tree, "b", "a"), tree);
  assert.deepEqual(navigate({ id: "a" }, "a", "z"), { id: "z" });
});

test("the arrow keys find the window on that side", () => {
  const tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "bottom");
  assert.equal(neighbour(tree, "a", "right"), "b");
  assert.equal(neighbour(tree, "c", "top"), "b");
  assert.equal(neighbour(tree, "c", "left"), "a");
  assert.equal(neighbour(tree, "a", "left"), undefined);
});

test("a point near an edge splits there; the middle takes the window's place", () => {
  const r = { x: 0, y: 0, w: 400, h: 400 };
  assert.equal(zoneAt(r, 380, 200), "right");
  assert.equal(zoneAt(r, 10, 200), "left");
  assert.equal(zoneAt(r, 200, 390), "bottom");
  assert.equal(zoneAt(r, 200, 200), "center");
});

test("what was kept comes back; the first version's list opens as a row; anything else is ignored", () => {
  const tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "bottom");
  const kept = parseSaved(
    JSON.stringify({ tree, sides: { b: { panel: "files", wide: true }, x: { panel: "files" } } }),
  );
  assert.deepEqual(kept?.tree, tree);
  assert.deepEqual(kept?.sides, { b: { panel: "files", wide: true } });
  const legacy = parseSaved(JSON.stringify(["a", "b"]));
  assert.deepEqual(leaves(legacy?.tree), ["a", "b"]);
  assert.equal((legacy?.tree as { dir?: string } | undefined)?.dir, "row");
  for (const bad of [null, "", "{", "[]", '{"tree":{"dir":"row","kids":[],"sizes":[]}}', '{"tree":{"id":3}}'])
    assert.equal(parseSaved(bad), undefined, String(bad));
  const twice = { dir: "row", kids: [{ id: "a" }, { id: "a" }], sizes: [0.5, 0.5] };
  assert.equal(parseSaved(JSON.stringify({ tree: twice })), undefined);
});

test("every window keeps its minimum, and one with its side panel open gets room for both", () => {
  const tree = insert(insert({ id: "a" }, "a", "b", "right"), "b", "c", "right");
  const { boxes } = layout(tree, { w: 1300, h: 900 });
  for (const r of boxes.values()) assert.ok(r.w >= 360, `width ${r.w}`);
  const two = insert({ id: "a" }, "a", "b", "right");
  const beside = layout(two, { w: 1300, h: 900 }, { a: 320 });
  assert.ok((beside.boxes.get("a")?.w ?? 0) >= 680);
  assert.ok((beside.boxes.get("b")?.w ?? 0) >= 360);
  assert.equal(fits(two, { w: 1000, h: 900 }, { a: 320 }), false, "no room for both: the panel floats instead");
  assert.ok(fits(two, { w: 1000, h: 900 }));
});

test("a divider beside a window held at its minimum moves it at the first step", () => {
  // A quarter of 1291 is under the minimum, so the last window is drawn at 360.
  const tree: SplitNode = { dir: "row", kids: [{ id: "a" }, { id: "b" }, { id: "c" }], sizes: [0.375, 0.375, 0.25] };
  const room = { w: 1309, h: 800 };
  const before = layout(tree, room);
  const line = before.dividers[1] as Divider;
  assert.ok(Math.abs(line.after.w - 360) <= 1);
  const pair = line.before.w + line.after.w;
  const after = layout(resize(tree, line.path, line.index, (line.before.w - 40) / pair, line.shares), room);
  assert.ok(Math.abs((after.boxes.get("c")?.w ?? 0) - (line.after.w + 40)) <= 1);
  assert.ok(Math.abs((after.boxes.get("a")?.w ?? 0) - (before.boxes.get("a")?.w ?? 0)) <= 1);
});
