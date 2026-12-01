import assert from "node:assert/strict";
import { test } from "node:test";
import { sameShimDocument, shimIdentity } from "./app-shim-policy.ts";

test("native app identities do not collapse punctuation or reveal the artifact ID", () => {
  assert.notEqual(shimIdentity("srf_a_b"), shimIdentity("srf_a-b"));
  assert.equal(shimIdentity("srf_notes"), shimIdentity("srf_notes"));
  assert.match(shimIdentity("srf_notes"), /^dev\.apx\.desktop\.app\.[0-9a-f]{32}$/);
});

test("only the exact artifact panel document retains credentials across fragment navigation", () => {
  const expected = "http://127.0.0.1:7498/?artifact=srf_notes";
  assert.equal(sameShimDocument(`${expected}#section`, expected), true);
  for (const candidate of [
    "http://127.0.0.1:7498/",
    "http://127.0.0.1:7498/?artifact=srf_board",
    "http://127.0.0.1:7498/other?artifact=srf_notes",
    "http://127.0.0.1:7499/?artifact=srf_notes",
    "data:text/html,hello",
    "not a URL",
  ])
    assert.equal(sameShimDocument(candidate, expected), false);
});
