import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskEvent } from "@apx/protocol";
import { historyLines } from "./history.ts";

const columns = [
  { id: "backlog", label: "Backlog" },
  { id: "review", label: "Review" },
];
const names = {
  column: (id: string) => ({ backlog: "Pending", review: "Review" })[id] ?? id,
  agent: (id: string) => ({ superagent: "Roby" })[id] ?? id,
  project: (id: string | null) => id ?? "Default",
  priority: (p: string) => p.toUpperCase(),
  when: () => "Sat 3",
};
const ev = (op: TaskEvent["op"], by: string, data: Record<string, unknown> = {}): TaskEvent => ({
  at: "2026-10-02T10:00:00Z",
  op,
  by,
  data,
});

test("history says who did what, by name, and where a move came from", () => {
  const lines = historyLines(
    [
      ev("create", "owner", { status: "backlog" }),
      ev("assign", "owner", { assignee: "superagent" }),
      ev("move", "superagent", { status: "review" }),
      ev("update", "owner", { priority: "high" }),
      ev("update", "owner", { due_at: "2026-10-03T12:00:00Z" }),
      ev("update", "owner", { due_at: null }),
      ev("update", "owner", { project_id: null }),
      ev("update", "owner", { title: "x" }),
      ev("assign", "owner", { assignee: null }),
      ev("done", "superagent"),
    ],
    columns,
    names,
  );
  assert.deepEqual(
    lines.map((l) => [l.by, l.key, l.vars]),
    [
      ["owner", "create", {}],
      ["owner", "assign", { agent: "Roby" }],
      ["superagent", "move", { from: "Pending", to: "Review" }],
      ["owner", "priority", { priority: "HIGH" }],
      ["owner", "due", { when: "Sat 3" }],
      ["owner", "undue", {}],
      ["owner", "project", { project: "Default" }],
      ["owner", "edit", {}],
      ["owner", "unassign", {}],
      ["superagent", "done", {}],
    ],
  );
});

test("a commitment's history says kept, missed and each new date agreed", () => {
  const lines = historyLines(
    [
      ev("renegotiate", "owner", { from: "2026-10-01T09:00:00Z", to: "2026-10-03T09:00:00Z" }),
      ev("drop", "superagent", { state: "dropped", outcome: "missed" }),
      ev("drop", "system", { state: "dropped", outcome: "expired" }),
      ev("reopen", "owner"),
      ev("done", "owner", { state: "done", outcome: "kept" }),
      ev("drop", "owner", { state: "dropped", outcome: "dropped" }),
    ],
    columns,
    names,
  );
  assert.deepEqual(
    lines.map((l) => [l.key, l.vars.when ?? ""]),
    [
      ["renegotiate", "Sat 3"],
      ["missed", ""],
      ["expired", ""],
      ["reopen", ""],
      ["kept", ""],
      ["drop", ""],
    ],
  );
});

test("an agent's notes and plan progress read as what it wrote, not as an edit", () => {
  const lines = historyLines(
    [
      ev("update", "vera", { plan: "- [x] Found the cause\n- [~] Fix it" }),
      ev("update", "vera", { plan: "- [x] Found the cause\n- [~] Fix it (Hinge tightened.)" }),
      ev("update", "vera", { plan: "- [x] Found the cause\n- [x] Fix it (Hinge tightened.)" }),
      ev("update", "vera", { note: "Step one done: half counted." }),
      ev("update", "vera", { note: "asked Scout for: Which paint is best?" }),
      ev("update", "vera", { note: "  " }),
    ],
    columns,
    names,
  );
  assert.deepEqual(
    lines.map((l) => [l.by, l.key, l.vars]),
    [
      ["vera", "plan", {}],
      ["vera", "planStep", { step: "Fix it (Hinge tightened.)" }],
      ["vera", "plan", {}],
      ["vera", "note", { note: "Step one done: half counted." }],
      ["vera", "asked", { agent: "Scout", what: "Which paint is best?" }],
      ["vera", "edit", {}],
    ],
  );
});
