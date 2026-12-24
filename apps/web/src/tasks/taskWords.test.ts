import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "@apx/protocol";
import { untilDay } from "../common/format.ts";
import { looksAgain, weekMore } from "./taskWords.ts";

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
