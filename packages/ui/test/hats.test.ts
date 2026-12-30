import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HAT_SHAPE_NAMES, HatMark, WornHat } from "../dist/hats.js";
import { AgentAvatar, BLOB_NAMES, BLOBS } from "../dist/index.js";
import { HAT_HEADS, seatHat } from "../src/hats/art.ts";

const bowler = { shape: "bowler" };
const mark = (shape: string) => renderToStaticMarkup(createElement(HatMark, { look: { shape } }));
const drawing = (html: string) => /href="([^"]+)"/.exec(html)?.[1] ?? "";

test("the fixed robot has its own eyes, is not a random face, and every brim sits above its eyes", () => {
  const blob = "base-robot";
  assert.ok(!Object.hasOwn(BLOBS, blob));
  const bare = renderToStaticMarkup(createElement(AgentAvatar, { name: "Daily", blob }));
  assert.match(bare, /base-robot\.webp/);
  assert.doesNotMatch(bare, /apx-blob__eyes|apx-hat/);
  for (const shape of HAT_SHAPE_NAMES) {
    const { x, y, width, height, room, eyes } = seatHat(shape, blob, []);
    assert.ok(y < 0 && y + height > 70 && y + height < 132, shape);
    assert.ok(room >= 0.6 && 256 - (256 - y) * room >= -0.5, shape);
    assert.ok(x >= 0 && x + width <= 256, shape);
    assert.equal(eyes, 0);
  }
});

test("every hat has a drawing of its own, there to be loaded", () => {
  const drawn = HAT_SHAPE_NAMES.map((shape) => drawing(mark(shape)));
  assert.equal(new Set(drawn).size, 35);
  for (const file of drawn) assert.ok(existsSync(fileURLToPath(file)), file);
});

test("a hat this app does not know is still drawn, and one from before keeps its likeness", () => {
  assert.equal(mark("from-later"), mark("bowler"));
  assert.equal(mark("constructor"), mark("bowler"));
  assert.equal(mark("gaucho"), mark("cowboy"));
  assert.equal(mark("pointed"), mark("wizard"));
});

test("every hat fits in the square of every face, with its eyes in sight", () => {
  assert.deepEqual(Object.keys(HAT_HEADS).sort(), [...BLOB_NAMES].sort());
  for (const blob of BLOB_NAMES)
    for (const shape of HAT_SHAPE_NAMES) {
      const { x, y, width, height, eyes, room } = seatHat(shape, blob, BLOBS[blob].eyes);
      const at = `${shape} on ${blob}`;
      // The head shrinks towards the middle of its feet.
      assert.ok(256 - (256 - y) * room >= -0.5, `${at}: cut above`);
      assert.ok(128 + (x - 128) * room >= -0.5 && 128 + (x + width - 128) * room <= 256.5, `${at}: cut at a side`);
      assert.ok(room >= 0.6 && room < 1, `${at}: a head of ${room}`);
      assert.ok(width > 60 && height > 30, `${at}: too small`);
      assert.ok(eyes >= 0 && eyes <= 12, at);
      const html = renderToStaticMarkup(createElement(WornHat, { look: { shape }, blob }));
      assert.doesNotMatch(html, /undefined|NaN/, at);
    }
});

test("an agent's face wears the hat it is given, and it does not move when it was already on", () => {
  const face = (hat?: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(AgentAvatar, { name: "Acme", blob: "menta", hat }));
  assert.doesNotMatch(face(), /apx-hat/);
  const worn = face(createElement(WornHat, { look: bowler, blob: "menta" }));
  assert.match(worn, /apx-hat--worn/);
  assert.doesNotMatch(worn, /is-on|is-off/);
  assert.doesNotMatch(face(createElement(WornHat, { look: undefined, blob: "menta" })), /apx-hat/);
});
