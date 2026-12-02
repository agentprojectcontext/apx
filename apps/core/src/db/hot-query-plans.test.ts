// Reads the panel, the engine's ticks and startup run often must not walk whole tables: on a store of gigabytes each
// scan freezes the core for seconds (DECISIONS.md#d-201). Without ANALYZE statistics SQLite plans the same way on an
// empty store as on a large one, so the plans checked here are the ones a large store gets.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { plan, recordingStore } from "../testkit/recording-store.ts";
import { openDb } from "./db.ts";

/** Tables that grow with every turn or message. */
const LARGE = [
  "threads",
  "messages",
  "runs",
  "steps",
  "steps_n",
  "model_log",
  "jobs",
  "outbox",
  "memory_episodes",
  "memory_work",
];

/**
 * Tables the plan reads whole, aliases resolved: row by row (`SCAN t`), or through every entry of a full index (`SCAN t
 * USING INDEX i`), which visits as many rows. A paged read's ordered walk stops at its limit, and a partial index
 * holds only the rows it is for: neither counts.
 */
function scannedTables(text: string, p: string, paged: boolean, partial: Set<string>): string[] {
  const alias = new Map([...text.matchAll(/"(\w+)" as "(\w+)"/g)].map((m) => [m[2], m[1]] as [string, string]));
  return [...p.matchAll(/^SCAN (\w+)(?: USING (?:COVERING )?INDEX (\w+))?(.*)$/gm)]
    .filter((m) => !m[3] && (!m[2] || (!paged && !partial.has(m[2]))))
    .map((m) => alias.get(m[1] as string) ?? (m[1] as string));
}

test("hot reads use an index on every large table, and paged lists never sort the whole table", async () => {
  const home = tempDir("apx-hot-plans-");
  const db = openDb(home.path);
  try {
    const { store, take } = recordingStore(db);
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const reads: Array<[string, () => unknown, { paged?: boolean }?]> = [
      ["threads.children", () => store.threads.children("th_a")],
      ["threads.sessions", () => store.threads.sessions("th_a")],
      ["threads.descendants", () => store.threads.descendants("th_a")],
      ["threads.byTask", () => store.threads.byTask("task_a")],
      ["threads.delegatedCounts", () => store.threads.delegatedCounts(["th_a", "th_b"])],
      ["threads.askedFrom", () => store.threads.askedFrom("th_a")],
      ["threads.consultsFrom", () => store.threads.consultsFrom("th_a")],
      ["threads.unreadByAgents", () => store.threads.unreadByAgents()],
      ["threads.holding", () => store.threads.holding()],
      ["threads.list by project", () => store.threads.list({ project_id: "p_a" })],
      ["messages.waitingIn", () => store.messages.waitingIn()],
      ["messages.waitingIn thread", () => store.messages.waitingIn("th_a")],
      ["runs.list", () => store.runs.list("th_a", 20), { paged: true }],
      ["runs.usage since", () => store.runs.usage(since)],
      ["runs.usage of chats", () => store.runs.usage("", undefined, ["th_a", "th_b"])],
      ["runs.jobs", () => store.runs.jobs(12), { paged: true }],
      ["runs.completedSince", () => store.runs.completedSince(since), { paged: true }],
      ["runs.completedSince window", () => store.runs.completedSince(since, "2099-01-01T00:00:00.000Z")],
      ["runs.activeDelegations", () => store.runs.activeDelegations("th_a")],
      ["jobs.finished", () => store.jobs.finished(12), { paged: true }],
      ["jobs.ofThread", () => store.jobs.ofThread("th_a", 70), { paged: true }],
      ["channels.outbox.recent", () => store.channels.outbox.recent(20), { paged: true }],
      ["channels.outbox.latestFor", () => store.channels.outbox.latestFor("msg_a")],
      ["agents.active", () => store.agents.active("agent_a")],
      ["retention.due", () => store.retention.due(1, 200), { paged: true }],
      ["retention.compactable", () => store.retention.compactable(since, 500), { paged: true }],
      [
        "retention.compactable after",
        () => store.retention.compactable(since, 500, { id: "run_a", ended_at: since }),
        { paged: true },
      ],
      ["retention.spans", () => store.retention.spans("run_a")],
      ["runs.searchSteps", () => store.runs.searchSteps(["browser", "open"], ["th_a", "th_b"], 10, ["run_a"])],
    ];
    const partial = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql LIKE '% WHERE %'")
        .all()
        .map((r) => String(r.name)),
    );
    const failures: string[] = [];
    for (const [name, read, opts] of reads) {
      take();
      read();
      const ran = take();
      assert.ok(ran.length, `${name} ran no statement`);
      for (const q of ran) {
        const p = plan(db, q);
        const scans = scannedTables(q.sql, p, !!opts?.paged && / limit /i.test(q.sql), partial).filter((t) =>
          LARGE.includes(t),
        );
        if (scans.length) failures.push(`${name} scans ${scans.join(", ")}:\n${p}`);
        if (opts?.paged && / limit /i.test(q.sql) && /USE TEMP B-TREE FOR ORDER BY/.test(p))
          failures.push(`${name} sorts before its limit:\n${p}`);
      }
    }
    assert.deepEqual(failures, []);
  } finally {
    db.close();
    await home.remove();
  }
});

/** Tables that stay a handful of rows: a delete in their parent may scan them. */
const SMALL_CHILDREN = new Set([
  "agents.project_id",
  "addresses.person_id",
  "suggestions.person_id",
  "channel_held.person_id",
  "stickers.media_id",
  "flows.project_id",
  "flow_graph_events.revision",
  "flow_graph_events.event_id",
  "flow_graph_nodes.event_id",
  "flow_graph_nodes.revision",
]);

test("every foreign key into a growing table has an index, so a cascading delete never scans its children", async () => {
  const home = tempDir("apx-fk-index-");
  const db = openDb(home.path);
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'")
      .all()
      .map((r) => String(r.name))
      .filter((t) => !t.startsWith("sqlite_"));
    const missing: string[] = [];
    for (const table of tables) {
      const indexes = db
        .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?`)
        .all(table)
        .map((r) => {
          const cols = db
            .prepare(`SELECT name FROM pragma_index_info(?) ORDER BY seqno`)
            .all(String(r.name))
            .map((c) => String(c.name));
          const where = /\bWHERE\s+(.+)$/is.exec(String(r.sql ?? ""))?.[1]?.trim() ?? "";
          return { cols, where };
        });
      const pk = db
        .prepare(`SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk`)
        .all(table)
        .map((c) => String(c.name));
      for (const fk of db.prepare(`SELECT "from" FROM pragma_foreign_key_list(?)`).all(table)) {
        const col = String(fk.from);
        const usable = (cols: string[], where: string) =>
          cols[0] === col && (!where || new RegExp(`^${col}\\s+IS\\s+NOT\\s+NULL$`, "i").test(where));
        if (pk[0] === col || indexes.some((i) => usable(i.cols, i.where))) continue;
        if (!SMALL_CHILDREN.has(`${table}.${col}`)) missing.push(`${table}.${col}`);
      }
    }
    assert.deepEqual(missing, []);
  } finally {
    db.close();
    await home.remove();
  }
});

test("store retention picks finished runs from one index, without reading each run", async () => {
  const home = tempDir("apx-retention-plans-");
  const db = openDb(home.path);
  try {
    const { store, take } = recordingStore(db);
    const since = "2026-02-01T00:00:00.000Z";
    const thread = store.threads.create({ kind: "loose", title: "Chat", agent_ids: ["superagent"] });
    db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 2400)
      INSERT INTO runs (id, thread_id, agent_id, trigger, state, input, started_at, deadline_at, ended_at, trimmed)
      SELECT printf('run_%05d', i), ?, 'superagent', 'user',
        CASE i % 4 WHEN 0 THEN 'working' WHEN 1 THEN 'completed' WHEN 2 THEN 'failed' ELSE 'canceled' END,
        '{}', ?, ?, ?, i % 4 FROM n`).run(thread.id, since, since, "2026-01-01T00:00:00.000Z");
    for (const analyzed of [false, true]) {
      if (analyzed) db.exec("ANALYZE");
      for (const [read, index, cursor] of [
        [() => store.retention.due(1, 200), "due", false],
        [() => store.retention.due(2, 200), "due", false],
        [() => store.retention.due(3, 200), "due", false],
        [() => store.retention.compactable(since, 500), "compactable", false],
        [
          () => store.retention.compactable(since, 500, { id: "run_a", ended_at: "2026-01-01T00:00:00.000Z" }),
          "compactable",
          true,
        ],
      ] as const) {
        take();
        read();
        for (const q of take()) {
          const p = plan(db, q);
          assert.match(p, new RegExp(`SEARCH runs USING COVERING INDEX runs_retention_${index}`), q.sql);
          assert.doesNotMatch(p, /TEMP B-TREE/, q.sql);
          const ops = db.prepare(`EXPLAIN ${q.sql}`).all(...q.params);
          assert.equal(ops.filter((op) => op.opcode === "OpenRead").length, 1, "only the covering index is opened");
          if (cursor)
            assert.ok(
              ops.some((op) => /^SeekG[ET]$/.test(String(op.opcode)) && String(op.p4) === "2"),
              "the next page seeks both ended_at and id, including a large equal-time prefix",
            );
        }
      }
    }
  } finally {
    db.close();
    await home.remove();
  }
});
