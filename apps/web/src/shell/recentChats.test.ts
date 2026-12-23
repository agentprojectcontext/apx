import assert from "node:assert/strict";
import { test } from "node:test";
import { RECENT_CHATS, recentChats } from "./recentChats.ts";

const chat = (id: string, minute: number, extra: object = {}) => ({
  id,
  kind: "loose" as const,
  updated_at: `2026-01-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
  ...extra,
});

test("the sidebar keeps the last chats, newest first, external sessions among them", () => {
  const list = [1, 2, 3, 4, 5, 6].map((n) => chat(`c${n}`, n));
  const shown = recentChats([...list, { ...chat("code", 9), kind: "code" as const }]);
  assert.equal(shown.length, RECENT_CHATS);
  assert.deepEqual(
    shown.map((t) => t.id),
    ["code", "c6", "c5", "c4", "c3"],
  );
});

test("a channel's chats and the super-agent's own one leave their place to the others", () => {
  const channel = { id: "mail", type: "email" } as never;
  const shown = recentChats([
    chat("mine", 1),
    { ...chat("home", 8), kind: "home" as const },
    { ...chat("mail", 9), channel },
  ]);
  assert.deepEqual(
    shown.map((t) => t.id),
    ["mine"],
  );
});
