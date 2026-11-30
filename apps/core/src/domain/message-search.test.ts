import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../db/db.ts";
import { tempDir } from "../testkit/platform.ts";
import { plan, recordingStore } from "../testkit/recording-store.ts";

const text = (t: string) => [{ type: "text" as const, text: t }];

test("recall finds the owner's words only in the given chats, and drops messages already in view", async () => {
  const home = tempDir("apx-message-recall-");
  const db = openDb(home.path);
  try {
    const { store } = recordingStore(db);
    const chat = (title: string) => store.threads.create({ kind: "loose", title, agent_ids: ["superagent"] });
    const mine = chat("Mine");
    const other = chat("Other");
    const said = store.messages.add({ thread_id: mine.id, author: { kind: "user" }, parts: text("the landing page") });
    store.messages.add({
      thread_id: mine.id,
      author: { kind: "agent", id: "superagent" },
      parts: text("landing done"),
    });
    store.messages.add({ thread_id: other.id, author: { kind: "user" }, parts: text("another landing") });

    const ids = (msgs: Array<{ id: string }>) => msgs.map((m) => m.id);
    assert.deepEqual(ids(store.messages.recall("landing", [mine.id], 10)), [said.id]);
    assert.equal(store.messages.recall("landing", [mine.id, other.id], 10).length, 2);
    assert.deepEqual(store.messages.recall("landing", [mine.id], 10, [said.id]), []);
  } finally {
    db.close();
    await home.remove();
  }
});

test("search keeps every word, filters by chat and leaves out the runs already in view", async () => {
  const home = tempDir("apx-message-search-");
  const db = openDb(home.path);
  try {
    const { store } = recordingStore(db);
    const chat = (title: string) => store.threads.create({ kind: "loose", title, agent_ids: ["superagent"] });
    const mine = chat("Mine");
    const other = chat("Other");
    const run = store.runs.create({
      thread_id: mine.id,
      agent_id: "superagent",
      trigger: "user",
      input: { origin: { kind: "user" }, text: "go" },
      deadline_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const owner = store.messages.add({ thread_id: mine.id, author: { kind: "user" }, parts: text("invoice for Acme") });
    store.messages.add({
      thread_id: mine.id,
      author: { kind: "agent", id: "superagent" },
      parts: text("sent the invoice to Acme"),
      run_id: run.id,
    });
    store.messages.add({ thread_id: other.id, author: { kind: "user" }, parts: text("Acme invoice copy") });

    const found = (chats: string[] | undefined, exclude = {}) =>
      store.messages.search("acme invoice", 10, chats, exclude).map((h) => h.message.thread_id);
    assert.deepEqual(found([mine.id]), [mine.id, mine.id]);
    assert.deepEqual(found([mine.id], { runs: [run.id] }), [mine.id]);
    assert.deepEqual(found([mine.id], { runs: [run.id], messages: [owner.id] }), []);
    assert.equal(found(undefined).length, 3);
    assert.deepEqual(store.messages.search("acme nothing", 10, [mine.id, other.id]), []);
  } finally {
    db.close();
    await home.remove();
  }
});

test("a message follows its chat when two chats of one person are joined, and leaves with a deleted chat", async () => {
  const home = tempDir("apx-message-join-");
  const db = openDb(home.path);
  try {
    const { store } = recordingStore(db);
    const chat = (conversation: string) =>
      store.threads.create({
        kind: "channel",
        title: "Dana",
        agent_ids: ["superagent"],
        channel: { id: "whatsapp", conversation },
      });
    const gone = chat("5491100000000@s.whatsapp.net");
    const kept = chat("12345@lid");
    store.messages.add({ thread_id: gone.id, author: { kind: "user" }, parts: text("lavavajillas roto") });
    assert.equal(store.threads.joinChats("whatsapp", "5491100000000@s.whatsapp.net", "12345@lid"), "joined");
    assert.equal(store.messages.recall("lavavajillas", [kept.id]).length, 1);
    assert.deepEqual(store.messages.recall("lavavajillas", [gone.id]), []);
    assert.equal(store.messages.search("lavavajillas", 10, [kept.id]).length, 1);
    store.threads.remove([kept.id]);
    assert.equal(Number(db.prepare("SELECT count(*) AS n FROM messages_n").get()?.n), 0);
  } finally {
    db.close();
    await home.remove();
  }
});

test("a common word in many chats reads only the messages a recall or search returns", async () => {
  const home = tempDir("apx-message-bound-");
  const db = openDb(home.path);
  try {
    const { store, take } = recordingStore(db);
    const mine = store.threads.create({ kind: "loose", title: "Mine", agent_ids: ["superagent"] });
    const other = store.threads.create({ kind: "loose", title: "Other", agent_ids: ["superagent"] });
    store.messages.add({ thread_id: mine.id, author: { kind: "user" }, parts: text("deploy the site") });
    for (let i = 0; i < 300; i++)
      store.messages.add({ thread_id: other.id, author: { kind: "user" }, parts: text(`deploy number ${i}`) });
    // Messages in chats the reader cannot see are skipped inside the index, before the limit.
    assert.equal(store.messages.recall("deploy", [mine.id], 5).length, 1);
    for (const read of [
      () => store.messages.recall("deploy", [mine.id, other.id], 5),
      () => store.messages.search("deploy", 5, [mine.id, other.id]),
    ]) {
      take();
      assert.equal(read().length, 5);
      const [q] = take();
      assert.ok(q);
      // Ranked from the word index alone; the messages table is read once per returned row, after the limit.
      const p = plan(db, q).split("\n");
      const reads = p.flatMap((line, i) => (/^(SCAN|SEARCH) (m|messages)\b/.test(line) ? [i] : []));
      assert.equal(reads.length, 1, p.join("\n"));
      assert.match(p[reads[0] as number] as string, /\(id=\?\)/);
      assert.ok(p.indexOf("SCAN c") >= 0 && p.indexOf("SCAN c") < (reads[0] as number), p.join("\n"));
    }
  } finally {
    db.close();
    await home.remove();
  }
});
