import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { saveOwnerIdentity } from "../domain/owner.ts";
import { seed } from "../domain/seed.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { callLine, callLineIndex, callName } from "./call-lines.ts";
import { greetingLine } from "./greetings.ts";

test("all call languages have three distinct, named or anonymous opening and closing lines", () => {
  for (const locale of ["es-AR", "es", "en-US"] as const) {
    for (const name of ["", "Little star", "A$&B", "A$`B", "A$'B", "A$$B"]) {
      for (const mode of ["quick", "call"] as const) {
        const hello = [0, 1, 2].map((i) => greetingLine(mode, locale, name, i));
        const bye = [0, 1, 2].map((i) => callLine("bye", locale, name, i));
        assert.equal(new Set(hello).size, 3);
        assert.equal(new Set(bye).size, 3);
        for (const text of [...hello, ...bye]) {
          if (name) assert.ok(text.includes(name));
          assert.doesNotMatch(text, /undefined|\{n\}|,\s*[?.]/);
        }
      }
    }
  }
});

test("the preferred name and each rotation survive a database reopen without read-side effects", async () => {
  const dir = tempDir("apx-call-lines-");
  let db = openDb(dir.path);
  try {
    let store = createStore(db, createBus());
    seed(store);
    saveOwnerIdentity(store, { name: "Ana Acme", call_me: "Little star" });
    assert.equal(callName(store), "Little star");
    assert.equal(callLineIndex(store, "hello", "call", "es"), 0);
    assert.equal(callLineIndex(store, "hello", "call", "es", true), 0);
    db.close();
    db = openDb(dir.path);
    store = createStore(db, createBus());
    assert.equal(callName(store), "Little star");
    assert.equal(callLineIndex(store, "hello", "call", "es"), 1);
    assert.equal(callLineIndex(store, "hello", "quick", "es"), 0);
    assert.equal(callLineIndex(store, "bye", "call", "es"), 0);
    assert.equal(callLineIndex(store, "hello", "call", "en-US"), 0);
    saveOwnerIdentity(store, { call_me: "" });
    assert.equal(callName(store), "Ana");
    saveOwnerIdentity(store, { name: "Owner" });
    assert.equal(callName(store), "");
  } finally {
    db.close();
    await dir.remove();
  }
});
