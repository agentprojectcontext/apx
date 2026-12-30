import assert from "node:assert/strict";
import test from "node:test";
import type { PendingInput } from "@apx/protocol";
import { canReply, currentQuestions } from "./questionKinds.ts";

const q = {
  kind: "question",
  state: "pending",
  id: "a",
  thread_id: "one",
  expires_at: new Date(1000).toISOString(),
} as PendingInput;
test("questions are scoped by thread, ordered, live and not expired", () => {
  const other = { ...q, id: "b" };
  const grouped = currentQuestions(
    [
      q,
      other,
      { ...q, state: "answered" },
      { ...q, expires_at: new Date(500).toISOString() },
      { ...q, thread_id: "two" },
    ],
    500,
  );
  assert.deepEqual(grouped.one, [q, other]);
  assert.equal(grouped.two?.length, 1);
});
test("quick answers are for questions, never approval, login, tab or publication cards", () => {
  assert.ok(canReply(q));
  for (const extra of [
    { kind: "confirm" as const },
    { tool: "browser_sign_in" },
    { tool: "browser_handoff" },
    { artifact_draft: "draft" },
    { folders: ["folder"] },
  ])
    assert.ok(!canReply({ ...q, ...extra }));
});
