import assert from "node:assert/strict";
import { test } from "node:test";
import { draftKeys, secureRequestKey } from "./request-key.ts";

test("request keys use secure randomness when randomUUID is unavailable on an HTTP origin", () => {
  const source = { getRandomValues: (bytes: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(bytes) };
  const keys = Array.from({ length: 100 }, () => secureRequestKey(source));
  assert.equal(new Set(keys).size, keys.length);
  for (const key of keys) assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("a client without secure randomness fails explicitly instead of using weak keys", () => {
  assert.throws(
    () => secureRequestKey({ getRandomValues: undefined } as unknown as Parameters<typeof secureRequestKey>[0]),
    /secure request key generator/,
  );
});

/** Keys counted from 1 and a clock the test moves. */
function drafts() {
  let made = 0;
  let at = 0;
  const keys = draftKeys(
    () => `key-${++made}`,
    () => at,
  );
  return { keys, later: (ms: number) => (at += ms) };
}

test("a failed send sent again as it is keeps its key", () => {
  const { keys, later } = drafts();
  keys.giveBack("ok", keys.take("ok"));
  later(5_000);
  assert.equal(keys.take("ok"), "key-1");
  assert.equal(keys.take("ok"), "key-2", "once sent, the same words are a new message");
});

test("the same words typed fresh after a failed send are a new message", () => {
  const { keys } = drafts();
  keys.giveBack("ok", keys.take("ok"));
  keys.edited();
  assert.equal(keys.take("ok"), "key-2");
});

test("a failed send's key is not kept for the same words much later", () => {
  const { keys, later } = drafts();
  keys.giveBack("ok", keys.take("ok"));
  later(60_000);
  assert.equal(keys.take("ok"), "key-2");
});
