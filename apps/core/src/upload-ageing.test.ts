// The daily check that ages out received files: past 90 days and held by nothing they go, logged once; younger ones,
// ones something still uses and anything outside media/uploads stay.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createBus } from "./bus.ts";
import { openDb } from "./db/db.ts";
import { createStore } from "./domain/store.ts";
import type { Log } from "./log.ts";
import { createOldFiles, UPLOAD_AGEING } from "./storage-old.ts";
import { tempDir } from "./testkit/platform.ts";

const DAY = 86_400_000;
const KB = 1024;

function recordingLog() {
  const lines: Array<{ fields: Record<string, unknown>; msg: string }> = [];
  const log: Log = {
    info: (fields, msg) => lines.push({ fields, msg }),
    warn: (fields, msg) => lines.push({ fields, msg }),
    error: (fields, msg) => lines.push({ fields, msg }),
  };
  return { log, lines };
}

test("received files past 90 days that nothing holds go; young, held and other files stay", async () => {
  const home = tempDir("apx-upload-ageing-");
  const outside = tempDir("apx-upload-outside-");
  const db = openDb(home.path);
  try {
    const store = createStore(db, createBus());
    const chat = store.threads.create({ kind: "loose", title: "Errands", agent_ids: ["superagent"] });
    const waiting = store.threads.create({ kind: "loose", title: "Later", agent_ids: ["superagent"] });
    let n = 0;
    const file = (dir: string, thread = chat.id) => {
      const name = `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, "0")}.jpg`;
      const abs = path.join(dir, name);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, Buffer.alloc(4 * KB, 1));
      return store.media.add({ kind: "image", mime: "image/jpeg", bytes: 4 * KB, path: abs, thread_id: thread });
    };
    const uploads = path.join(home.path, "media", "uploads", "2026-01-01");
    const unused = file(uploads);
    const shown = file(uploads);
    store.messages.add({
      thread_id: chat.id,
      author: { kind: "user" },
      parts: [{ type: "image", media_id: shown.id, alt: "image" }],
      quiet: true,
    });
    const inRoutine = file(uploads);
    db.prepare(`INSERT INTO routines (id, name, agent_id, schedule, prompt, created_at, updated_at)
      VALUES ('rtn_1', 'Post', 'superagent', '{"kind":"cron","cron":"0 9 * * *"}', ?, ?, ?)`).run(
      `Post ${path.basename(inRoutine.path)} every morning`,
      new Date().toISOString(),
      new Date().toISOString(),
    );
    const inFlow = file(uploads);
    // Only what the draft quotes matters here, not the flow it belongs to.
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare(`INSERT INTO flow_graph_drafts (flow_id, version, graph) VALUES ('flw_1', 1, ?)`).run(
      JSON.stringify({ nodes: [{ attach: inFlow.id }] }),
    );
    db.exec("PRAGMA foreign_keys = ON");
    const inExtension = file(uploads);
    db.prepare(`INSERT INTO extensions (id, manifest, hash, dir, source, installed_at, updated_at, settings)
      VALUES ('acme', '{}', 'h', 'x', 'local', ?, ?, ?)`).run(
      new Date().toISOString(),
      new Date().toISOString(),
      JSON.stringify({ logo: inExtension.path }),
    );
    const continued = file(uploads, waiting.id);
    db.prepare(`INSERT INTO chat_continuations
      (id, thread_id, agent_id, purpose, condition, expires_at, created_at, state, authority)
      VALUES ('cont_1', ?, 'superagent', 'look again', '{}', '2099-01-01T00:00:00.000Z', ?, 'pending', 'owner')`).run(
      waiting.id,
      new Date().toISOString(),
    );
    const sent = file(path.join(home.path, "media", "sent", "2026-01-01"));
    const made = file(path.join(home.path, "media", "2026-01-01"));
    const elsewhere = file(outside.path);

    const { log, lines } = recordingLog();
    let told = 0;
    const at = (days: number) =>
      createOldFiles({
        home: home.path,
        store: store.mediaAging,
        log,
        changed: () => told++,
        limits: { maxEntries: 10_000, deadlineMs: 60_000, now: () => Date.now() + days * DAY },
      });

    assert.deepEqual(await at(89).ageUploads(), { files: 0, freed_bytes: 0 }, "89 days old: everything stays");
    assert.equal(lines.length, 0, "nothing freed, nothing logged");

    const r = await at(91).ageUploads();
    assert.equal(r.files, 2, "the unused one and the one only a message in an unpinned chat shows");
    assert.ok(r.freed_bytes >= 8 * KB);
    assert.ok(!fs.existsSync(unused.path) && !fs.existsSync(shown.path));
    assert.equal(store.media.get(unused.id), undefined);
    for (const m of [inRoutine, inFlow, inExtension, continued, sent, made, elsewhere]) {
      assert.ok(fs.existsSync(m.path), `kept: ${m.path}`);
      assert.ok(store.media.get(m.id));
    }
    const part = store.messages.list(chat.id)[0]?.parts[0];
    assert.ok(part && "removed_at" in part && part.removed_at, "the message still says what was there");
    assert.equal(lines.length, 1, "one line per run");
    assert.deepEqual(lines[0]?.fields, { files: 2, freed_bytes: r.freed_bytes, days: UPLOAD_AGEING.days });
    assert.equal(told, 1);

    // The check runs the same pass, and a second run finds nothing left to do.
    await at(91).check.run();
    assert.equal(lines.length, 1);
    assert.equal(at(91).check.everyMs, UPLOAD_AGEING.everyMs);
  } finally {
    db.close();
    await home.remove();
    await outside.remove();
  }
});
