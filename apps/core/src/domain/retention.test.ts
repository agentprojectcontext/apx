import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../db/db.ts";
import { tempDir } from "../testkit/platform.ts";
import { recordingStore } from "../testkit/recording-store.ts";
import { type RunMark, TRIMMED } from "./retention.ts";

test("retention limits ordered eligible runs and seeks through equal end times without gaps", async () => {
  const home = tempDir("apx-retention-pages-");
  const db = openDb(home.path);
  try {
    const { store } = recordingStore(db);
    const thread = store.threads.create({ kind: "loose", title: "Chat", agent_ids: ["superagent"] });
    const end = "2026-01-01T00:00:00.000Z";
    const cutoff = "2026-02-01T00:00:00.000Z";
    const fixtures: Array<{ id: string; state: string; trimmed: number; ended_at: string | null }> = [];
    const insert = db.prepare(`INSERT INTO runs
      (id, thread_id, agent_id, trigger, state, input, started_at, deadline_at, ended_at, trimmed)
      VALUES (?, ?, 'superagent', 'user', ?, '{}', ?, ?, ?, ?)`);
    db.exec("BEGIN");
    for (let i = 0; i < 2400; i++) {
      const r = {
        id: `run_${String(i).padStart(5, "0")}`,
        state: ["completed", "failed", "canceled", "working", "queued", "submitted", "input-required"][i % 7] as string,
        trimmed: i % 4,
        ended_at: i % 11 === 0 ? null : i % 13 === 0 ? cutoff : end,
      };
      fixtures.push(r);
      insert.run(r.id, thread.id, r.state, end, cutoff, r.ended_at, r.trimmed);
    }
    db.exec("COMMIT");
    const finished = (r: (typeof fixtures)[number]) =>
      r.ended_at !== null && ["completed", "failed", "canceled"].includes(r.state);
    for (const level of Object.values(TRIMMED)) {
      const due = fixtures.filter((r) => finished(r) && r.trimmed < level);
      due.sort(
        (a, b) =>
          a.trimmed - b.trimmed ||
          (a.ended_at as string).localeCompare(b.ended_at as string) ||
          a.id.localeCompare(b.id),
      );
      for (const limit of [0, 9, 2400])
        assert.deepEqual(
          store.retention.due(level, limit).map((r) => ({ ...r })),
          due.slice(0, limit).map((r) => ({ id: r.id, thread_id: thread.id, trimmed: r.trimmed })),
        );
    }
    const eligible = fixtures.filter((r) => finished(r) && r.trimmed < 3 && (r.ended_at as string) < cutoff);
    eligible.sort((a, b) => (a.ended_at as string).localeCompare(b.ended_at as string) || a.id.localeCompare(b.id));
    const seen: string[] = [];
    let mark: RunMark | undefined;
    for (;;) {
      const page = store.retention.compactable(cutoff, 7, mark);
      assert.ok(page.length <= 7);
      if (!page.length) break;
      for (const r of page) {
        seen.push(r.id);
        store.retention.mark(r.id, TRIMMED.compacted);
      }
      mark = page.at(-1);
    }
    assert.deepEqual(
      seen,
      eligible.map((r) => r.id),
    );
    assert.deepEqual(store.retention.compactable(cutoff, 7), []);
    // Rows exactly on the cutoff are deferred, not lost from the index.
    const next = store.retention.compactable("2026-03-01T00:00:00.000Z", 2400);
    assert.deepEqual(
      next.map((r) => r.id),
      fixtures.filter((r) => finished(r) && r.trimmed < 3 && r.ended_at === cutoff).map((r) => r.id),
    );
  } finally {
    db.close();
    await home.remove();
  }
});
