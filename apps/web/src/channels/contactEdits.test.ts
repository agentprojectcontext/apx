import assert from "node:assert/strict";
import { test } from "node:test";
import { settled } from "./contactEdits.ts";

const saved = { muted: false, supervised: true, perms: { notes: false as const, any_hour: false as const } };

test("what goes back to how it is saved is no longer an edit, so a save cannot undo what changed since", () => {
  assert.deepEqual(settled({ how: "show", perms: { notes: false } }, saved), {});
  assert.deepEqual(settled({ perms: { requests: null } }, saved), {}, "left to the account, as it already was");
  assert.deepEqual(settled({ name: "Ana", how: "none", perms: { any_hour: null } }, saved), {
    name: "Ana",
    how: "none",
    perms: { any_hour: null },
  });
});
