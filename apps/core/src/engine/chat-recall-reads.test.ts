import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../db/db.ts";
import { tempDir } from "../testkit/platform.ts";
import { plan, recordingStore } from "../testkit/recording-store.ts";
import { recallChats } from "./chat-recall.ts";
import type { MemoryIndex } from "./memory-index.ts";

const noEpisodes = { searchEpisodes: async () => [] } as unknown as MemoryIndex;

test("a turn's chat recall reads the chats it may recall from, not every chat of the office", async () => {
  const home = tempDir("apx-recall-reads-");
  const db = openDb(home.path);
  try {
    const { store, take } = recordingStore(db);
    for (const id of ["superagent", "helper"])
      store.agents.upsert({
        id,
        name: id,
        role: "",
        kind: id === "superagent" ? "secretary" : "agent",
        browser_profile: "shared",
      });
    const chat = (title: string, agent: string) => store.threads.create({ kind: "loose", title, agent_ids: [agent] });
    const current = chat("Now", "superagent");
    const earlier = chat("Earlier", "superagent");
    store.messages.add({
      thread_id: earlier.id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "the Northwind invoice draft" }],
    });
    // Chats of another agent the recall may never use: they must not be read one by one.
    for (let i = 0; i < 40; i++) chat(`Helper ${i}`, "helper");
    take();
    const found = await recallChats(store, noEpisodes, "superagent", current, "where is the Northwind invoice draft");
    assert.ok(found, "the agent's earlier chat is recalled from");
    const ran = take();
    const scans = ran.filter((q) => /^SCAN threads\b(?! USING)/m.test(plan(db, q)));
    assert.deepEqual(
      scans.map((q) => q.sql),
      [],
      "no statement reads every chat",
    );
    // Each chat the recall may use is checked; the helper's 40 are never looked at.
    const lookups = ran.filter((q) => /^select "context" from "threads" where "id" = \?$/.test(q.sql.trim())).length;
    assert.ok(lookups <= 12, `${lookups} chat context reads`);
  } finally {
    db.close();
    await home.remove();
  }
});
