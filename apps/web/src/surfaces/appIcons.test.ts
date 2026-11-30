import assert from "node:assert/strict";
import { test } from "node:test";

// The desktop bridge as each app has it: absent on the web, with the icon tools in the desktop app.
const win = globalThis as unknown as { window?: { apxDesktop?: Record<string, unknown> } };
win.window = {};
const { appIconPlatform, iconGlyph } = await import("./appIcons.ts");

test("an icon shows the first character a person reads, emoji and accents whole", () => {
  assert.equal(iconGlyph("  pantry list"), "P");
  assert.equal(iconGlyph("élan"), "É");
  assert.equal(iconGlyph("👩‍🍳 Recipes"), "👩‍🍳");
  assert.equal(iconGlyph(""), "A");
});

test("only the desktop app offers an icon, named for its own system", () => {
  win.window = {};
  assert.equal(appIconPlatform(), undefined);
  win.window = { apxDesktop: { platform: "darwin" } };
  assert.equal(appIconPlatform(), undefined, "an older desktop app without the tools offers nothing");
  for (const [platform, expected] of [
    ["darwin", "darwin"],
    ["win32", "win32"],
    ["linux", "linux"],
    ["freebsd", "linux"],
  ]) {
    win.window = { apxDesktop: { platform, addAppIcon: () => null } };
    assert.equal(appIconPlatform(), expected);
  }
});
