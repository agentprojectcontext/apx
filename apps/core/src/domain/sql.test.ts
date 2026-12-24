import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { sql } from "./sql.ts";

test("a transaction SQLite undid by itself tells what went wrong", () => {
  const db = new DatabaseSync(":memory:");
  const q = sql(db);
  assert.throws(
    () =>
      q.tx(() => {
        // What a full disk does to it.
        db.exec("ROLLBACK");
        throw new Error("disk is full");
      }),
    /disk is full/,
  );
  assert.equal(
    q.tx(() => "again"),
    "again",
  );
  db.close();
});
