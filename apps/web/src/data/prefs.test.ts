import assert from "node:assert/strict";
import { test } from "node:test";
import { initialsOf, prefs, setPrefs, TEXT_SIZES, textSizeOf } from "./prefs.ts";

test("text size accepts only the device presets", () => {
  for (const size of TEXT_SIZES) assert.equal(textSizeOf(size), size);
  for (const value of [undefined, null, -100, 0, 99, 200, "130", {}, Number.NaN]) assert.equal(textSizeOf(value), 100);
});

test("text size persists without replacing other device preferences and survives blocked storage", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const before = prefs.get();
  let saved = "";
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        setItem: (_key: string, value: string) => {
          saved = value;
        },
      },
    });
    setPrefs({ textSize: 130, font: "mono" });
    assert.equal(prefs.get().textSize, 130);
    assert.equal(JSON.parse(saved).textSize, 130);
    assert.equal(JSON.parse(saved).font, "mono");
    setPrefs({ textSize: undefined });
    assert.equal(prefs.get().textSize, 100);
    assert.equal(JSON.parse(saved).textSize, 100);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("Storage blocked");
      },
    });
    setPrefs({ textSize: 85 });
    assert.equal(prefs.get().textSize, 85);
    assert.equal(prefs.get().font, "mono");
  } finally {
    prefs.set(before);
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("initials leave out a handle in brackets and anything that is not a letter or digit", () => {
  assert.equal(initialsOf("lufermalgo (@lufermalgo)"), "LU");
  assert.equal(initialsOf("Alex Lee"), "AL");
  assert.equal(initialsOf("@allensheshar"), "AL");
  assert.equal(initialsOf("(@solo)"), "SO");
  assert.equal(initialsOf("  "), "?");
});

test("an Inbox saved on a tab that is gone opens on Chats; the ones there are stay", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    for (const [saved, shown] of [
      ["direct", "chats"],
      ["tasks", "tasks"],
      ["channels", "channels"],
      ["routines", "routines"],
    ]) {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: { getItem: () => JSON.stringify({ inboxTab: saved, inboxTaskOrder: ["done"] }) },
      });
      const fresh: string = `./prefs.ts?saved=${saved}`;
      const { prefs: loaded } = (await import(fresh)) as { prefs: typeof prefs };
      assert.equal(loaded.get().inboxTab, shown);
      assert.equal("inboxTaskOrder" in loaded.get(), false);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
