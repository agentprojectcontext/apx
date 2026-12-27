import assert from "node:assert/strict";
import { test } from "node:test";
import { hideSessionKeys } from "./whatsapp-log.ts";

test("a chat's encryption session is never printed, whatever the level; other lines are", () => {
  const lines: unknown[][] = [];
  const keep = (...args: unknown[]) => void lines.push(args);
  const out = { log: keep, info: keep, warn: keep, error: keep };
  hideSessionKeys(out);
  hideSessionKeys(out);
  const session = { indexInfo: { closed: -1 }, currentRatchet: { ephemeralKeyPair: { privKey: Buffer.from("k") } } };
  out.info("Closing session:", session);
  out.warn("Session already closed", session);
  out.error("Failed to decrypt message with any known session...");
  assert.deepEqual(lines, [["Failed to decrypt message with any known session..."]]);
});
