import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "@apx/protocol";
import { byStand, listOf, markOf, matchesWords, sortLists, standOf, stepTasks } from "./taskLists.ts";

const task = (id: string, more: Partial<Task> = {}): Task =>
  ({ id, title: id, state: "open", kind: "task", activity_at: "2026-01-01T00:00:00Z", ...more }) as Task;
const ids = (list: Task[]) => list.map((t) => t.id);

test("each entry is in its own list; one with no list from an older core goes by its kind", () => {
  const { shown } = sortLists([
    task("trip", { list: "tasks", view: "working" }),
    task("milk", { list: "errands", kind: "errand" }),
    task("video", { list: "ideas" }),
    task("call", { list: "commitments", kind: "commitment" }),
    task("legacy"),
  ]);
  assert.deepEqual(
    [ids(shown.tasks), ids(shown.errands), ids(shown.ideas), ids(shown.commitments)],
    [["trip", "legacy"], ["milk"], ["video"], ["call"]],
  );
  assert.equal(listOf(task("old", { kind: "commitment" })), "commitments");
});

test("tasks go by whose turn it is: the owner's, an agent's, nobody's; what has a date goes in its order", () => {
  const { shown } = sortLists([
    task("old", { list: "tasks", view: "working" }),
    task("new", { list: "tasks", view: "queued", activity_at: "2026-01-03T00:00:00Z" }),
    task("asks", { list: "tasks", view: "waiting" }),
    task("undated", { list: "commitments" }),
    task("later", { list: "commitments", due_at: "2026-02-02T00:00:00Z" }),
    task("sooner", { list: "commitments", remind_at: "2026-02-01T00:00:00Z" }),
  ]);
  assert.deepEqual(ids(shown.tasks), ["asks", "old", "new"]);
  assert.deepEqual(
    byStand(shown.tasks).map((g) => [g.stand, ids(g.tasks)]),
    [
      ["pending", ["asks"]],
      ["working", ["old"]],
      ["paused", ["new"]],
    ],
  );
  assert.deepEqual(ids(shown.commitments), ["sooner", "later", "undated"]);
});

test("pending is a state of the four lists: the tasks that wait, and every open idea, errand and commitment", () => {
  const all = [
    task("asks", { list: "tasks", view: "waiting" }),
    task("works", { list: "tasks", view: "working" }),
    task("later", { list: "tasks", view: "scheduled" }),
    task("stopped", { list: "tasks", view: "paused" }),
    task("unbegun", { list: "tasks", view: "queued" }),
    task("milk", { list: "errands", kind: "errand", view: "queued" }),
    task("video", { list: "ideas", view: "waiting" }),
    task("ended", { list: "tasks", state: "done", view: "closed" }),
    // Deleting stops first, so an errand brought back comes stopped: it is still something to do.
    task("back", { list: "errands", kind: "errand", view: "paused", paused_at: "2026-01-02T00:00:00Z" }),
    task("bought", { list: "errands", kind: "errand", state: "done", view: "closed" }),
  ];
  assert.deepEqual(all.map(standOf), [
    "pending",
    "working",
    "paused",
    "paused",
    "paused",
    "pending",
    "pending",
    "closed",
    "pending",
    "closed",
  ]);
  const pending = sortLists(all, { stand: "pending" });
  assert.deepEqual(
    [ids(pending.shown.tasks), ids(pending.shown.errands), ids(pending.shown.ideas), ids(pending.folded.tasks)],
    [["asks"], ["milk", "back"], ["video"], []],
  );
  // The counts say what each state would show, whichever is picked.
  assert.deepEqual(pending.counts, { open: 8, pending: 4, working: 1, paused: 3, closed: 2 });
  assert.deepEqual(ids(sortLists(all, { stand: "paused" }).shown.tasks), ["later", "stopped", "unbegun"]);
});

test("a core from before the views says where a task stands by what it had", () => {
  assert.deepEqual(
    [{ awaits_owner: true }, { proposed: true }, { paused_at: "2026-01-02T00:00:00Z" }, {}].map((more) =>
      standOf(task("old", { assignee: "vera", ...more })),
    ),
    ["pending", "pending", "paused", "working"],
  );
});

test("ended ones fold under each list, and are the list when the filter asks for them", () => {
  const all = [
    task("open", { list: "tasks", view: "working" }),
    task("first", { list: "tasks", state: "done" }),
    task("last", { list: "tasks", state: "dropped", activity_at: "2026-01-09T00:00:00Z" }),
  ];
  const open = sortLists(all);
  assert.deepEqual([ids(open.shown.tasks), ids(open.folded.tasks)], [["open"], ["last", "first"]]);
  const closed = sortLists(all, { stand: "closed" });
  assert.deepEqual([ids(closed.shown.tasks), ids(closed.folded.tasks)], [["last", "first"], []]);
});

test("the project and who does it narrow the four lists and their counts", () => {
  const all = [
    task("a", { list: "tasks", view: "working", assignee: "vera", project_id: "acme" }),
    task("b", { list: "tasks", view: "working", assignee: "nova", project_id: "acme" }),
    task("c", { list: "tasks", view: "working", assignee: "vera" }),
  ];
  const { shown, counts } = sortLists(
    all,
    { stand: "open", agent: "vera", project: "acme" },
    "",
    (t, project) => t.project_id === project,
  );
  assert.deepEqual([ids(shown.tasks), counts.open], [["a"], 1]);
});

test("the search reads the four lists by any of their words, in any order, with or without accents", () => {
  const catalog = task("Renovar el catálogo", { list: "tasks", summary: "Falta la portada", tags: ["acme"] });
  for (const words of ["CATALOGO", "portada renovar", "acme", "  "]) assert.ok(matchesWords(catalog, words), words);
  assert.equal(matchesWords(catalog, "catálogo feria"), false);
  const { shown, folded } = sortLists(
    [
      catalog,
      task("Mandar el catálogo", { list: "commitments", kind: "commitment" }),
      task("Catálogo viejo", { list: "tasks", state: "done" }),
      task("Feria", { list: "ideas" }),
    ],
    undefined,
    "catalogo",
  );
  assert.deepEqual(
    [ids(shown.tasks), ids(shown.commitments), ids(shown.ideas), ids(folded.tasks)],
    [["Renovar el catálogo"], ["Mandar el catálogo"], [], ["Catálogo viejo"]],
  );
});

test("a task's chip says where it stands; an errand, idea or commitment is only pending or closed", () => {
  const kept = (more: Partial<Task>) => markOf(task("t", { list: "tasks", ...more }));
  assert.deepEqual(
    (["waiting", "paused", "scheduled", "queued", "working"] as const).map((view) => kept({ view })),
    ["waiting", "paused", "scheduled", "queued", "working"],
  );
  assert.equal(markOf(task("milk", { list: "errands", kind: "errand", view: "paused" })), "pending");
  assert.deepEqual([kept({ state: "done" }), kept({ state: "dropped" })], ["done", "dropped"]);
});

test("an answer shows each task its steps touched once, in the order it got to them", () => {
  const step = (id?: string) => ({ type: "tool", task: id });
  assert.deepEqual(stepTasks([step("b"), step(), { type: "text", task: "x" }, step("a"), step("b")]), ["b", "a"]);
});
