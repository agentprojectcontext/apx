// The core names a hat's look; the design system draws it. A name with no drawing would show another hat.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HAT_COLORS, HAT_SHAPES } from "@apx/protocol";
import { HAT_COLOR_NAMES, HAT_SHAPE_NAMES } from "@apx/ui/hats";

test("every shape and color the core may give has its own drawing", () => {
  assert.deepEqual([...HAT_SHAPE_NAMES].sort(), [...HAT_SHAPES].sort());
  assert.deepEqual([...HAT_COLOR_NAMES].sort(), [...HAT_COLORS].sort());
});
