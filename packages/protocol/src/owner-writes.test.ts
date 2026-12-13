import assert from "node:assert/strict";
import test from "node:test";
import { Thread } from "./domain.ts";
import { methods } from "./methods.ts";

const base = {
  id: "t1",
  kind: "code",
  title: "Review",
  agent_ids: ["superagent"],
  state: "idle",
  created_at: "2026-12-13T00:00:00Z",
  updated_at: "2026-12-13T00:00:00Z",
};

test("a thread carries whether the owner writes in it (DECISIONS.md#d-311)", () => {
  assert.equal(Thread.parse({ ...base, owner_writes: false }).owner_writes, false);
  assert.equal(Thread.parse(base).owner_writes, undefined);
  assert.equal(Thread.safeParse({ ...base, owner_writes: "no" }).success, false);
});

test("threads.create takes an owner's session only as for_owner: true", () => {
  const params = methods["threads.create"].params;
  const session = { kind: "code", agent_id: "superagent", engine: "codex" };
  assert.ok(params.safeParse({ ...session, for_owner: true }).success);
  assert.equal(params.safeParse({ ...session, for_owner: false }).success, false);
});
