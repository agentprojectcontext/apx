import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { openDb } from "./db.ts";
import { undoStagesOffline } from "./doctor-repair.ts";
import { MIGRATIONS } from "./migrations.ts";
import { TASK_HOLD } from "./migrations-task-hold.ts";
import { TASK_STAGES, undoTaskStages } from "./migrations-task-stages.ts";

const AT = MIGRATIONS.indexOf(TASK_STAGES);

function olderStore(home: string) {
  const db = new DatabaseSync(path.join(home, "apx.db"));
  db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  for (const m of MIGRATIONS.slice(0, AT)) db.exec(m);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(AT));
  const task = db.prepare(
    "INSERT INTO tasks (id, title, status, plan, thread_id, assignee, created_by, created_at, updated_at, activity_at) VALUES (?, 'Renew the Acme catalog', 'doing', ?, ?, 'vera', 'owner', '2026-01-01', '2026-01-09', '2026-01-09')",
  );
  task.run("task_list", "- [x] Check photos\n- [~] Write texts\n- [ ] Publish", "th_1");
  task.run("task_free", "# Approach\nStart with the photos.\nThen the texts.", "th_2");
  task.run("task_none", null, "th_3");
  task.run("task_blank", "  \n ", "th_4");
  const event = db.prepare(
    "INSERT INTO task_events (task_id, at, op, by, data) VALUES ('task_list', ?, 'update', 'vera', ?)",
  );
  event.run("2026-01-02", JSON.stringify({ plan: "- [~] Check photos\n- [ ] Write texts" }));
  event.run("2026-01-03", JSON.stringify({ plan: "- [x] Check photos\n- [ ] Write texts" }));
  event.run("2026-01-04", JSON.stringify({ plan: "- [x] Check photos\n- [ ] Write texts\n- [ ] Publish" }));
  const rows = db.prepare("SELECT * FROM tasks ORDER BY id").all();
  const events = db.prepare("SELECT * FROM task_events ORDER BY n").all();
  db.close();
  return { rows, events };
}

test("a plan kept before stages becomes them once, with only the dates its history proves", async () => {
  const tmp = tempDir();
  const before = olderStore(tmp.path);
  const db = openDb(tmp.path);
  try {
    const store = createStore(db, createBus());
    store.taskStages.fromPlans();
    const list = store.taskStages.list("task_list");
    assert.deepEqual(
      list.map((s) => [s.title, s.state, s.done_at]),
      [
        ["Check photos", "done", "2026-01-03"],
        ["Write texts", "doing", undefined],
        ["Publish", "pending", undefined],
      ],
    );
    assert.equal(list[1]?.updated_at, undefined, "nothing recorded when it started, so no date is made up");
    const [free] = store.taskStages.list("task_free");
    assert.equal(free?.title, "Approach");
    assert.equal(free?.note, "# Approach\nStart with the photos.\nThen the texts.", "free text is kept whole");
    assert.deepEqual(store.taskStages.list("task_none"), []);
    assert.deepEqual(store.taskStages.list("task_blank"), []);
    assert.deepEqual(store.tasks.get("task_list")?.stage_counts, { pending: 1, doing: 1, done: 1 });
    assert.equal(store.tasks.get("task_none")?.stage_counts, undefined);
    store.taskStages.fromPlans();
    assert.deepEqual(store.taskStages.list("task_list"), list, "a second start changes nothing");
    const columns = Object.keys(before.rows[0] ?? {}).join(", ");
    assert.deepEqual(
      db
        .prepare(`SELECT ${columns} FROM tasks ORDER BY id`)
        .all()
        .map((row) => ({ ...row })),
      before.rows.map((row) => ({ ...row })),
      "the tasks themselves are untouched",
    );
    assert.deepEqual(db.prepare("SELECT * FROM task_events ORDER BY n").all(), before.events);
  } finally {
    db.close();
    await tmp.remove();
  }
});

test("a stopped store goes back to the version before stages with its tasks and later plans, and a copy", async () => {
  const tmp = tempDir();
  const before = olderStore(tmp.path);
  const db = openDb(tmp.path);
  const store = createStore(db, createBus());
  store.taskStages.fromPlans();
  const third = store.taskStages.list("task_list")[2];
  store.taskStages.change("task_list", [{ id: third?.id, state: "done" }], {}, { by: "vera" });
  store.taskTrash.put("task_free");
  // Later releases' migrations go back first: only the last one applied may be taken off.
  const last = MIGRATIONS.at(-1) === TASK_HOLD && AT === MIGRATIONS.length - 2;
  db.close();
  try {
    if (last) {
      const { version, backup } = undoStagesOffline(tmp.path);
      assert.equal(version, AT);
      assert.ok(fs.existsSync(backup));
    }
    const old = new DatabaseSync(path.join(tmp.path, "apx.db"));
    try {
      if (last) {
        const rows = old.prepare("SELECT * FROM tasks ORDER BY id").all();
        assert.deepEqual(Object.keys(rows[0] ?? {}), Object.keys(before.rows[0] ?? {}));
        assert.equal(rows.find((r) => r.id === "task_free")?.state, "dropped", "what was deleted stays put away");
        const plan = rows.find((r) => r.id === "task_list")?.plan;
        assert.equal(plan, "- [x] Check photos\n- [~] Write texts\n- [x] Publish", "what changed since is in the plan");
      }
      assert.throws(() => undoTaskStages(old, MIGRATIONS, AT), /cannot go back/);
    } finally {
      old.close();
    }
    openDb(tmp.path).close();
  } finally {
    await tmp.remove();
  }
});
