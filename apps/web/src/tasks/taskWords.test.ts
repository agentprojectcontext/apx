import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "@apx/protocol";
import { untilDay } from "../common/format.ts";
import type { T } from "../i18n/index.ts";
import { looksAgain, weekMore } from "./taskStands.ts";
import { stateOf } from "./taskWords.ts";

const now = new Date(2026, 9, 5, 15);
const at = (day: number, hour = 15) => new Date(2026, 9, day, hour);

test("a task that follows something lasts a week more, and never past a month from today", () => {
  assert.equal(weekMore(at(8).toISOString(), now.getTime()), at(15).toISOString());
  assert.equal(
    weekMore(new Date(2026, 10, 2, 15).toISOString(), now.getTime()),
    new Date(2026, 10, 5, 15).toISOString(),
  );
  assert.equal(weekMore(new Date(2026, 10, 5, 12).toISOString(), now.getTime()), undefined, "it already does");
});

test("the days left are the calendar's, not whole days of hours", () => {
  assert.equal(untilDay(at(6, 1).toISOString(), now).left, 1);
  assert.equal(untilDay(at(5, 23).toISOString(), now).left, 0);
  assert.match(untilDay(at(9).toISOString(), now).day, /9/);
  assert.match(untilDay(at(28).toISOString(), now).day, /oct/i);
});

test("the next look shows only while it is to come and nothing waits for the owner", () => {
  const task = (fields: Partial<Task>) =>
    ({ state: "open", status: "doing", active_until: at(9).toISOString(), ...fields }) as Task;
  const look_at = at(6).toISOString();
  assert.equal(looksAgain(task({ look_at }), now.getTime()), look_at);
  assert.equal(looksAgain(task({ look_at, view: "waiting" }), now.getTime()), undefined);
  assert.equal(looksAgain(task({ look_at }), at(7).getTime()), undefined, "already past");
  assert.equal(looksAgain(task({ look_at: at(9).toISOString() }), now.getTime()), undefined, "the end says it");
});

test("a task always says how it stands, whatever that is", () => {
  const t = ((key: string) => key) as unknown as T;
  const open = { state: "open", status: "doing" };
  for (const [fields, word, tone] of [
    [{ ...open, view: "working" }, "taskPanel.stage.doing", "info"],
    [{ ...open, view: "waiting", awaits_owner: true }, "tasks.awaitsYou", "warning"],
    [{ ...open, view: "paused", paused_at: at(1).toISOString() }, "taskPanel.stopped.day", "neutral"],
    [{ ...open, status: "todo", view: "queued" }, "taskPanel.view.unbegun", "neutral"],
    // Begun, and nobody on it: as stopped as one the owner stopped.
    [
      { ...open, status: "todo", view: "queued", chats: 1, activity_at: at(1).toISOString() },
      "taskPanel.stopped.day",
      "neutral",
    ],
    [{ ...open, view: "scheduled", start_at: at(12).toISOString() }, "tasks.row.starts", "neutral"],
    [{ ...open, status: "review", view: "waiting" }, "taskPanel.view.toReview", "violet"],
    [{ ...open, status: "review", reviewer: "vera", view: "working" }, "taskPanel.view.review", "violet"],
    [{ ...open, proposed: true, view: "waiting" }, "tasks.row.proposed", "violet"],
    // An errand is only the owner's to do.
    [{ ...open, kind: "errand", list: "errands", view: "queued" }, "tasks.mark.pending", "neutral"],
    [{ ...open, view: "working", active_until: at(9).toISOString() }, "taskPanel.until", "brand"],
    // From a core before it said the view.
    [open, "taskPanel.stage.doing", "info"],
    [{ state: "done", status: "doing", view: "closed" }, "tasks.done", "brand"],
    [{ state: "dropped", status: "doing", view: "closed" }, "tasks.dropped", "neutral"],
  ] as const)
    assert.deepEqual(stateOf(fields as unknown as Task, t), { word, tone });
});
