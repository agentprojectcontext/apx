import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderConfig } from "../config.ts";
import { firstByteBudget } from "./local-models.ts";

test("only a single keyless loopback chat gets extra prefill time unless explicitly configured", () => {
  const p: ProviderConfig = {
    id: "near",
    transport: "openai-chat",
    key: "none",
    base_url: "http://127.0.0.1:1234/v1",
    models: ["small"],
  };
  assert.equal(firstByteBudget(p, true), 270_000);
  assert.equal(firstByteBudget(p, false), 45_000);
  assert.equal(firstByteBudget(p, true, 45_000), 45_000);
  assert.equal(firstByteBudget({ ...p, key: "secret://a" }, true), 45_000);
  assert.equal(firstByteBudget({ ...p, base_url: "https://example.com" }, true), 45_000);
});
