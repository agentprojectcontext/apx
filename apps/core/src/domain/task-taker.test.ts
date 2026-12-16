// An accepted proposal nobody holds goes to its proposer when it can work there, else the project's lead, else the
// super-agent (D-317).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { tempDir } from "../testkit/platform.ts";
import { seed } from "./seed.ts";
import { createStore } from "./store.ts";
import { acceptedTaker } from "./task-taker.ts";

test("an accepted proposal goes to its proposer, else the project's lead, else the super-agent", async () => {
  const dir = tempDir("apx-task-taker-");
  const db = openDb(dir.path);
  const store = createStore(db, createBus());
  seed(store);
  try {
    for (const id of ["northwind", "acme"]) store.projects.upsert({ id, name: id });
    const agent = (id: string, project: string, lead = false, parent?: string) =>
      store.agents.upsertApc({
        id,
        name: id,
        parent,
        project_id: project,
        slug: id,
        role: "Engineering",
        prompt: "",
        extra: { orchestrator: lead ? true : undefined },
      });
    agent("nw-lead", "northwind", true);
    agent("nw-builder", "northwind", false, "nw-lead");
    agent("acme-qa", "acme");

    assert.equal(acceptedTaker(store, { proposed_by: "nw-builder" }, "northwind"), "nw-builder");
    assert.equal(
      acceptedTaker(store, { proposed_by: "acme-qa" }, "northwind"),
      "nw-lead",
      "the proposer works elsewhere",
    );
    assert.equal(acceptedTaker(store, { proposed_by: "owner" }, "northwind"), "nw-lead");
    assert.equal(acceptedTaker(store, { proposed_by: "nw-builder" }, undefined), "superagent", "Home has no team");
    assert.equal(
      acceptedTaker(store, { proposed_by: "superagent" }, "acme"),
      "superagent",
      "a global agent works there",
    );
    assert.equal(acceptedTaker(store, {}, "acme"), "acme-qa", "a team of one is led by its only agent");
  } finally {
    db.close();
    await dir.remove();
  }
});
