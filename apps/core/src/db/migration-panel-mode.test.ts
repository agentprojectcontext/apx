import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { panelMode } from "../domain/panel-mode.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { openDb } from "./db.ts";
import { MIGRATIONS } from "./migrations.ts";

const AT = MIGRATIONS.findIndex((m) => m.includes("setting:panel_mode"));

/** The mode a store from before simple was the default opens with. */
function modeAfter(fill: (db: DatabaseSync) => void) {
  const tmp = tempDir();
  const old = new DatabaseSync(path.join(tmp.path, "apx.db"));
  old.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  for (const m of MIGRATIONS.slice(0, AT)) old.exec(m);
  old.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(AT));
  fill(old);
  old.close();
  const db = openDb(tmp.path);
  try {
    return panelMode(createStore(db, createBus()));
  } finally {
    db.close();
    tmp.remove();
  }
}
const chat = (db: DatabaseSync) =>
  db.exec(
    "INSERT INTO threads (id, title, kind, agent_ids, created_at, updated_at) VALUES ('th_1', 'Acme', 'home', '[]', '2026-01-01', '2026-01-01')",
  );

test("an install in use keeps its whole panel, one that chose simple stays simple, and a new one starts simple", () => {
  assert.equal(modeAfter(chat), "advanced");
  assert.equal(
    modeAfter((db) => {
      chat(db);
      db.exec("INSERT INTO meta (key, value) VALUES ('setting:panel_mode', 'simple')");
    }),
    "simple",
  );
  assert.equal(
    modeAfter(() => {}),
    "simple",
  );
});
