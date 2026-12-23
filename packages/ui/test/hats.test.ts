import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HAT_COLOR_NAMES, HAT_SHAPE_NAMES, HatMark, WornHat } from "../dist/hats.js";
import { AgentAvatar, BLOB_NAMES } from "../dist/index.js";
import { HAT_FIT } from "../src/hats/art.ts";

const red = { shape: "bowler", color: "red" };

test("every hat draws in every color, each its own, with no value left without a paint", () => {
  const drawn = new Set<string>();
  for (const shape of HAT_SHAPE_NAMES)
    for (const color of HAT_COLOR_NAMES) {
      const html = renderToStaticMarkup(createElement(HatMark, { look: { shape, color } }));
      assert.doesNotMatch(html, /undefined|NaN/, `${shape} ${color}`);
      drawn.add(html);
    }
  assert.equal(drawn.size, HAT_SHAPE_NAMES.length * HAT_COLOR_NAMES.length);
});

test("a hat this app does not know is still drawn", () => {
  const html = renderToStaticMarkup(createElement(HatMark, { look: { shape: "from-later", color: "from-later" } }));
  assert.equal(html, renderToStaticMarkup(createElement(HatMark, { look: red })));
});

test("a hat sits on every face APX has, in a place made for that face", () => {
  assert.deepEqual(Object.keys(HAT_FIT).sort(), [...BLOB_NAMES].sort());
});

test("an agent's face wears the hat it is given, and it does not move when it was already on", () => {
  const face = (hat?: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(AgentAvatar, { name: "Acme", blob: "menta", hat }));
  assert.doesNotMatch(face(), /apx-hat/);
  const worn = face(createElement(WornHat, { look: red, blob: "menta" }));
  assert.match(worn, /apx-hat--worn/);
  assert.doesNotMatch(worn, /is-on|is-off/);
  assert.doesNotMatch(face(createElement(WornHat, { look: undefined, blob: "menta" })), /apx-hat/);
});
