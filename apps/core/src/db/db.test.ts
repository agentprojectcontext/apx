import assert from "node:assert/strict";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { openDb } from "./db.ts";

// See DECISIONS.md#d-251: a commit waits on no fsync; the log reaches the disk at checkpoints.
test("the store opens with a write-ahead log whose commits are synced at checkpoints", async () => {
  await using home = tempDir("apx-db-");
  const db = openDb(home.path);
  try {
    const value = (name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0];
    assert.equal(value("journal_mode"), "wal");
    // 1 is NORMAL; FULL (2) would fsync the log on every commit.
    assert.equal(value("synchronous"), 1);
  } finally {
    db.close();
  }
});

// See HISTORY.md#store-page-cache: with SQLite's 2 MiB default nearly every read of a large store went to the disk.
test("the store keeps 64 MiB of pages in memory", async () => {
  await using home = tempDir("apx-db-cache-");
  const db = openDb(home.path);
  try {
    // A negative cache_size is KiB, not pages.
    assert.equal(Object.values(db.prepare("PRAGMA cache_size").get() ?? {})[0], -64 * 1024);
  } finally {
    db.close();
  }
});
