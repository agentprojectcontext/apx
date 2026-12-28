import assert from "node:assert/strict";
import { test } from "node:test";
import { actsOf, standsAs } from "./taskStands.ts";

const entry = (more: object) => ({
  title: "Catalog",
  state: "open",
  status: "doing",
  kind: "task",
  list: "tasks",
  view: "working",
  chats: 1,
  awaits_owner: false,
  activity_at: "2026-10-05T10:00:00Z",
  ...more,
});

test("each state says itself once and leads with the step it asks for", () => {
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  for (const [more, stand, first, leads] of [
    [{}, "doing", "stop", undefined],
    [{ awaits_owner: true, view: "waiting" }, "waiting", "stop", undefined],
    [{ paused_at: soon, view: "paused" }, "stopped", "resume", true],
    [{ view: "queued" }, "stopped", "resume", true],
    [{ view: "queued", chats: 0 }, "unbegun", "start", true],
    [{ view: "scheduled", start_at: soon }, "later", "startNow", true],
    [{ active_until: soon }, "until", "stop", undefined],
    [{ status: "review", view: "waiting" }, "toReview", "approve", true],
    [{ status: "review", reviewer: "agt_1" }, "review", "stop", undefined],
    [{ proposed: true, list: "ideas" }, "proposed", "accept", true],
    [{ proposed: true, list: "ideas", proposal_intent: "capture" }, "proposed", "keepIdea", true],
    [{ list: "ideas" }, "pending", "start", true],
    [{ kind: "errand", list: "errands" }, "pending", "did", true],
    [{ kind: "commitment", list: "commitments" }, "pending", "kept", true],
    [{ state: "done", view: "closed" }, "done", "reopen", undefined],
    [{ state: "dropped", outcome: "expired" }, "expired", "reopen", undefined],
  ] as const) {
    const task = entry(more);
    assert.equal(standsAs(task).stand, stand, JSON.stringify(more));
    assert.deepEqual(actsOf(task)[0], { act: first, ...(leads ? { leads } : {}) }, JSON.stringify(more));
  }
});

test("one that follows something can be given a week more or ended, not marked done", () => {
  const active_until = new Date(Date.now() + 3 * 86_400_000).toISOString();
  assert.deepEqual(
    actsOf(entry({ active_until })).map((a) => a.act),
    ["stop", "weekMore", "endNow", "drop"],
  );
});
