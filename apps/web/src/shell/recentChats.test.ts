import assert from "node:assert/strict";
import { test } from "node:test";
import { chatsBeside, RECENT_CHATS, recentChats } from "./recentChats.ts";

const chat = (id: string, minute: number, extra: object = {}) => ({
  id,
  kind: "loose" as const,
  state: "completed" as const,
  updated_at: `2026-01-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
  ...extra,
});

test("the sidebar keeps the last chats, newest first, external sessions among them", () => {
  const list = [1, 2, 3, 4, 5, 6, 7, 8, 10].map((n) => chat(`c${n}`, n));
  const shown = recentChats([...list, { ...chat("code", 9), kind: "code" as const }]);
  assert.equal(shown.length, RECENT_CHATS);
  assert.deepEqual(
    shown.map((t) => t.id),
    ["c10", "code", "c8", "c7", "c6", "c5", "c4", "c3"],
  );
});

test("what works now is always in sight, the super-agent's own chat too", () => {
  const list = [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => chat(`c${n}`, n));
  const shown = recentChats([...list, chat("home", 1, { kind: "home", state: "working" })]);
  assert.deepEqual(
    shown.map((t) => t.id),
    ["home", "c10", "c9", "c8", "c7", "c6", "c5", "c4"],
  );
});

test("a channel's chats leave their place to the others", () => {
  const channel = { id: "mail", type: "email" } as never;
  const shown = recentChats([
    chat("mine", 1),
    { ...chat("mail", 9), channel },
    { ...chat("busy", 8), channel, state: "working" as const },
  ]);
  assert.deepEqual(
    shown.map((t) => t.id),
    ["mine"],
  );
});

test("shortcuts in quick access take the place of the oldest chats, never of the last five", () => {
  assert.deepEqual([0, 2, 3, 4, 5, 12].map(chatsBeside), [8, 8, 7, 6, 5, 5]);
});
