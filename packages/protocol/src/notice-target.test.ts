import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeEvent, noticeTarget, noticeTask } from "./notice-target.ts";

test("a notice about a task opens that task, whatever it tells of it", () => {
  for (const ref of ["task_abc", "review:task_abc", "stuck:task_abc"])
    assert.deepEqual(noticeTarget({ kind: "task", ref, thread_id: "th_1" }), { open: "task", task: "task_abc" }, ref);
  assert.equal(noticeTask({ kind: "due", ref: "task_abc" }), "task_abc");
  assert.equal(noticeTask({ kind: "run", ref: "work:task_abc" }), "task_abc", "its work stopped");
  assert.equal(noticeTask({ kind: "run", ref: "task_abc" }), undefined);
  assert.equal(noticeTask({ kind: "task" }), undefined);
  assert.deepEqual(noticeTarget({ kind: "task", ref: "proposal-author:a1" }), { open: "place", place: "tasks" });
});

test("a calendar reminder names the event's series and has nothing to open", () => {
  assert.equal(noticeEvent({ kind: "due", ref: "event:merienda" }), "merienda");
  assert.deepEqual(noticeTarget({ kind: "due", ref: "event:merienda" }), { open: "nothing" });
  assert.deepEqual(noticeTarget({ kind: "due", ref: "alarm:a1", thread_id: "th_1" }), {
    open: "thread",
    thread: "th_1",
  });
  assert.deepEqual(noticeTarget({ kind: "due", ref: "alarm:a1" }), { open: "nothing" });
  assert.equal(noticeEvent({ kind: "due", ref: "task_abc" }), undefined);
  assert.equal(noticeEvent({ kind: "agent", ref: "event:merienda" }), undefined);
  assert.equal(noticeEvent({ kind: "due", ref: "event:" }), undefined);
});

test("every other notice leads to its chat, or to where it is settled when it has none", () => {
  const phone = `phone-link:${"a".repeat(64)}`;
  assert.deepEqual(noticeTarget({ kind: "channel", ref: "unanswered:th_1", thread_id: "th_1" }), {
    open: "thread",
    thread: "th_1",
  });
  assert.deepEqual(noticeTarget({ kind: "agent", ref: "agent-folder:p_1" }), { open: "folder", project: "p_1" });
  assert.deepEqual(noticeTarget({ kind: "agent", ref: phone }), { open: "phone", ref: phone });
  assert.deepEqual(noticeTarget({ kind: "channel", ref: "pairing:ABC" }), { open: "pairing", code: "ABC" });
  assert.deepEqual(noticeTarget({ kind: "channel" }), { open: "place", place: "channels" });
  assert.deepEqual(noticeTarget({ kind: "run" }), { open: "place", place: "computers" });
  assert.deepEqual(noticeTarget({ kind: "routine" }), { open: "place", place: "routines" });
});
