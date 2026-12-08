import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { publicJob } from "../domain/jobs.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { openDb } from "./db.ts";
import { MIGRATIONS } from "./migrations.ts";

test("job authority migration preserves historical command state without inventing a binding", async () => {
  await using home = tempDir("apx-job-migration-");
  let db = new DatabaseSync(path.join(home.path, "apx.db"));
  try {
    db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    for (const migration of MIGRATIONS.slice(0, -1)) db.exec(migration);
    db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('schema_version',?)").run(String(MIGRATIONS.length - 1));
    db.prepare(
      "INSERT INTO jobs(id,kind,thread_id,title,cwd,state,background,started_at,ended_at,exit_code) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).run("job_kept", "terminal", "thread_kept", "Validate", home.path, "failed", 1, "2026-10-01", "2026-10-01", 1);
    db.close();
    db = openDb(home.path);
    const store = createStore(db, createBus());
    const job = store.jobs.get("job_kept");
    assert.ok(job);
    assert.equal(job.state, "failed");
    assert.equal(job.exit_code, 1);
    assert.equal(job.background, true);
    assert.equal(job.task_binding, undefined);
    assert.equal(job.result_kept, undefined);
    assert.equal("task_binding" in publicJob(job), false);
    assert.equal("result_kept" in publicJob(job), false);
    assert.equal(store.jobs.keepResult(job.id), true);
    assert.equal(store.jobs.keepResult(job.id), false);
  } finally {
    if (db.isOpen) db.close();
  }
});
