import assert from "node:assert/strict";
import test from "node:test";
import type { Message, Part } from "@apx/protocol";
import { railWindow } from "../routines/railWindow.ts";
import { messageMark } from "./messageMark.ts";

const mark = (...parts: Part[]) => messageMark({ parts, author: { kind: "user" } } as Message, false, {});
test("timeline distinguishes a pending decision even after another one was answered", () => {
  const question = { type: "input", input_id: "in_1", kind: "question", prompt: "Which?", state: "pending" } as const;
  const done = { ...question, input_id: "in_2", state: "answered" } as const;
  assert.equal(mark(done).tone, "settled");
  assert.equal(mark(question, done).tone, "waiting");
  assert.equal(mark(done, question).excerpt, "Which?");
  assert.ok(mark({ type: "text", text: "long".repeat(500) }).width > mark({ type: "text", text: "Hi" }).width);
  assert.equal(mark({ type: "text", text: "Hi" }).tone, "owner");
});
test("large chats fit the same compact window as routine runs around the current message", () => {
  const { from, to } = railWindow(5000, 4520, 300);
  assert.equal(to - from, 31);
  assert.ok(from <= 4520 && to > 4520 && (to - from) * 8 + 52 <= 300);
});
