import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { pruneCompactBackups, pruneJobLogs } from "./disk-upkeep.ts";

const DAY = 86_400_000;
const MB = 1048576;
const NOW = Date.parse("2026-12-02T12:00:00Z");

function put(home: string, rel: string, bytes: number, ageMs = 0): void {
  const p = path.join(home, ...rel.split("/"));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(bytes, 1));
  const at = (NOW - ageMs) / 1000;
  fs.utimesSync(p, at, at);
}
const names = (home: string, sub: string) => fs.readdirSync(path.join(home, sub)).sort();

test("old command output goes, then the oldest until the rest fits, and a recent one stays", async () => {
  const dir = tempDir("apx-upkeep-");
  try {
    put(dir.path, "jobs/job_old.log", MB, 20 * DAY);
    put(dir.path, "jobs/job_a.log", 3 * MB, 5 * DAY);
    put(dir.path, "jobs/job_b.log", 3 * MB, 3 * DAY);
    put(dir.path, "jobs/job_live.log", 3 * MB, 60_000);
    put(dir.path, "jobs/notes.txt", MB, 30 * DAY);
    const limits = { jobLogDays: 14, jobLogBytes: 7 * MB, jobLogBusyMs: 3600_000 };
    const r = await pruneJobLogs(dir.path, NOW, limits);
    assert.equal(r.files, 2);
    assert.equal(r.freed_bytes, 4 * MB);
    assert.deepEqual(names(dir.path, "jobs"), ["job_b.log", "job_live.log", "notes.txt"]);
    assert.deepEqual(await pruneJobLogs(path.join(dir.path, "none"), NOW, limits), { files: 0, freed_bytes: 0 });
  } finally {
    await dir.remove();
  }
});

test("a command still writing is never cut for size, even when over the cap", async () => {
  const dir = tempDir("apx-upkeep-");
  try {
    put(dir.path, "jobs/job_live.log", 3 * MB, 1000);
    const r = await pruneJobLogs(dir.path, NOW, { jobLogDays: 14, jobLogBytes: MB, jobLogBusyMs: 3600_000 });
    assert.equal(r.files, 0);
  } finally {
    await dir.remove();
  }
});

test("only the newest compaction copies stay, with their side files; other backups are untouched", async () => {
  const dir = tempDir("apx-upkeep-");
  try {
    for (const d of ["20261101-100000", "20261110-100000", "20261120-100000"])
      put(dir.path, `backups/apx-before-compact-${d}.db`, 10);
    put(dir.path, "backups/apx-before-compact-20261101-100000.db-wal", 5);
    put(dir.path, "backups/core.env", 5);
    put(dir.path, "backups/migration-abc/apx.db", 5);
    const r = await pruneCompactBackups(dir.path, 2);
    assert.equal(r.files, 2);
    assert.deepEqual(names(dir.path, "backups"), [
      "apx-before-compact-20261110-100000.db",
      "apx-before-compact-20261120-100000.db",
      "core.env",
      "migration-abc",
    ]);
  } finally {
    await dir.remove();
  }
});
