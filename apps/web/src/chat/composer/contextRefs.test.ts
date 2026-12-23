import assert from "node:assert/strict";
import { test } from "node:test";
import { addRef, refsOf, removeRef, restoreRefs, takeRefs, withRefs } from "./contextRefs.ts";

test("context added to a message goes after the words, each by kind, id and name", () => {
  assert.equal(withRefs("hola", []), "hola", "nothing added: the words alone");
  assert.equal(
    withRefs("look at this", [
      { kind: "task", id: "tk_1", label: "Launch the blog" },
      { kind: "file", id: "docs/plan.md", label: "plan.md" },
    ]),
    "look at this\n\n[context the owner added]\n- task tk_1: Launch the blog\n- file: docs/plan.md",
  );
});

test("a widget context keeps its stable name separate from the editable draft", () => {
  const widget = { kind: "widget" as const, id: "weekly-report", label: "Weekly report" };
  addRef("th_widget", widget);
  assert.deepEqual(refsOf("th_widget"), [widget]);
  assert.equal(
    withRefs("Add a chart", takeRefs("th_widget")),
    "Add a chart\n\n[context the owner added]\n- widget weekly-report: Weekly report",
  );
  assert.deepEqual(refsOf("th_widget"), []);
});

test("each chat keeps its own context once, until it is sent or given back", () => {
  const task = { kind: "task" as const, id: "tk_1", label: "Launch the blog" };
  addRef("th_a", task);
  addRef("th_a", task);
  assert.equal(refsOf("th_a").length, 1, "added once");
  assert.equal(refsOf("th_b").length, 0, "another chat has none");
  const taken = takeRefs("th_a");
  assert.equal(refsOf("th_a").length, 0, "taken with the message");
  restoreRefs("th_a", taken);
  assert.deepEqual(refsOf("th_a"), [task], "a failed send gives it back");
  removeRef("th_a", task);
  assert.equal(refsOf("th_a").length, 0);
});

test("a message is about one task: it goes apart from the words, and picking another takes its place", () => {
  const first = { kind: "task" as const, id: "tk_1", label: "Launch the blog", about: true as const };
  const second = { kind: "task" as const, id: "tk_2", label: "Renew the catalog", about: true as const };
  const file = { kind: "file" as const, id: "docs/plan.md", label: "plan.md" };
  addRef("th_about", { kind: "task", id: "tk_1", label: "Launch the blog" });
  addRef("th_about", first);
  assert.deepEqual(refsOf("th_about"), [first], "only context before, now what the message is about");
  addRef("th_about", file);
  addRef("th_about", second);
  assert.deepEqual(refsOf("th_about"), [file, second]);
  assert.equal(withRefs("the red one", [second]), "the red one", "the words go as they were written");
  assert.equal(
    withRefs("the red one", takeRefs("th_about")),
    "the red one\n\n[context the owner added]\n- file: docs/plan.md",
  );
});

test("a task picked while a message was failing is not replaced by that message's own", () => {
  const first = { kind: "task", id: "tk_1", label: "Catalog", about: true } as const;
  const later = { kind: "task", id: "tk_2", label: "Fair", about: true } as const;
  const file = { kind: "file", id: "docs/plan.md", label: "plan.md" } as const;
  addRef("late", first);
  addRef("late", file);
  const taken = takeRefs("late");
  addRef("late", later);
  restoreRefs("late", taken);
  assert.deepEqual(refsOf("late"), [later, file]);
});
