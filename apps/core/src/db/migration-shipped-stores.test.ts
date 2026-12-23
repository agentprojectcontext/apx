// A store as an earlier version left it, with something of the owner's in every table the later migrations reach, opens
// whole: every row and link kept, and each entry in the list its owner would look for it in.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { openDb } from "./db.ts";
import { MIGRATIONS } from "./migrations.ts";
import { TASK_HOLD } from "./migrations-task-hold.ts";
import { TASK_STAGES } from "./migrations-task-stages.ts";

type Row = Record<string, unknown>;
/** Every ordinary table's rows; the search indexes are rebuilt from them. */
function rows(db: DatabaseSync): Map<string, Row[]> {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'",
    )
    .all() as Array<{ name: string }>;
  return new Map(
    tables.map((t) => [
      t.name,
      db
        .prepare(`SELECT * FROM "${t.name}"`)
        .all()
        .map((r) => ({ ...r })),
    ]),
  );
}

function seed(home: string, version: number): Map<string, Row[]> {
  const db = new DatabaseSync(path.join(home, "apx.db"));
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  for (const m of MIGRATIONS.slice(0, version)) db.exec(m);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(version));
  /** Fills what the table asks for and the test does not say. */
  const put = (table: string, row: Row) => {
    const columns = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<Record<string, unknown>>;
    const full: Row = { ...row };
    for (const c of columns)
      if (c.notnull && c.dflt_value === null && !(String(c.name) in full))
        full[String(c.name)] = /INT|REAL/.test(String(c.type)) ? 0 : /_at$|^at$/.test(String(c.name)) ? AT : "";
    const keys = Object.keys(full);
    db.prepare(`INSERT INTO "${table}" (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(
      ...(Object.values(full) as Array<string | number | null>),
    );
  };
  put("persons", { id: "per_ana", name: "Ana", role: "contact" });
  put("persons", { id: "per_leo", name: "Leo", role: "blocked" });
  put("addresses", { id: "adr_leo", person_id: "per_leo", channel: "tg", external_id: "8002" });
  const task = (id: string, more: Row = {}) => {
    put("threads", { id: `th_${id}`, kind: "task", title: id, agent_ids: '["superagent"]', context: "{}" });
    put("tasks", {
      id: `task_${id}`,
      title: id,
      status: "backlog",
      state: "open",
      thread_id: `th_${id}`,
      created_by: "owner",
      ...more,
    });
    put("task_events", { task_id: `task_${id}`, op: "create", by: "owner", data: "{}" });
  };
  task("plan", { assignee: "vera", status: "doing", plan: "- [x] Photos\n- [ ] Texts" });
  task("idea");
  task("errand", { kind: "errand" });
  task("reminder", { remind_at: "2027-01-05T10:00:00Z" });
  task("promise", { kind: "commitment", person_id: "per_ana", owed_by: "owner", awaits_owner: 1 });
  task("proposal", { proposed: 1, assignee: "vera", kind: "errand" });
  task("closed", { state: "done" });
  const before = rows(db);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [], "the store starts sound");
  db.close();
  return before;
}
const AT = "2026-10-01T10:00:00.000Z";

// The schema versions v2.20.4 and the staging of this branch left behind.
for (const [from, version] of [
  ["v2.20.4", 142],
  ["staging before the blocked list and the stages", 146],
] as const)
  test(`a store from ${from} opens with every row, sound links and each entry in its list`, async () => {
    const tmp = tempDir();
    const before = seed(tmp.path, version);
    const db = openDb(tmp.path);
    try {
      const store = createStore(db, createBus());
      store.taskStages.fromPlans();
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.deepEqual({ ...db.prepare("PRAGMA integrity_check").get() }, { integrity_check: "ok" });
      const after = rows(db);
      for (const [table, old] of before) {
        if (table === "meta") continue;
        const columns = Object.keys(old[0] ?? {});
        const now = (after.get(table) ?? []).map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));
        for (const row of old)
          assert.ok(
            now.some((r) => isSame(r, row)),
            `${table}: ${JSON.stringify(row)}`,
          );
      }
      const list = (id: string) => store.tasks.get(`task_${id}`)?.list;
      assert.deepEqual(["plan", "idea", "errand", "reminder", "promise", "proposal"].map(list), [
        "tasks",
        "ideas",
        "errands",
        "commitments",
        "commitments",
        "ideas",
      ]);
      assert.deepEqual(
        store.taskStages.list("task_plan").map((s) => [s.title, s.state]),
        [
          ["Photos", "done"],
          ["Texts", "pending"],
        ],
      );
      assert.equal(store.tasks.get("task_closed")?.state, "done");
      const plan = store.tasks.get("task_plan");
      assert.deepEqual([plan?.hat, plan?.paused_at], [undefined, undefined], "nothing stopped, and no hat on");
      const left = "SELECT count(*) AS n FROM tasks WHERE deleted_at IS NOT NULL OR hat IS NOT NULL";
      assert.deepEqual({ ...db.prepare(left).get() }, { n: 0 });
      assert.equal(store.persons.get("per_leo")?.role, "blocked");
      assert.deepEqual(store.channelBlocks.list(), [], "the blocked list starts empty; the core fills it");
    } finally {
      db.close();
      await tmp.remove();
    }
  });

test("what came after staging runs in one order: the blocked list, the stages, the stop, the hats", () => {
  const at = (what: string) => MIGRATIONS.findIndex((m) => m.includes(what));
  const order = [
    at("CREATE TABLE channel_blocks "),
    MIGRATIONS.indexOf(TASK_STAGES),
    MIGRATIONS.indexOf(TASK_HOLD),
    at("ALTER TABLE projects ADD COLUMN hats "),
  ];
  assert.deepEqual(order, [146, 147, 148, 149]);
});

const isSame = (a: Row, b: Row) => JSON.stringify(a) === JSON.stringify(b);
