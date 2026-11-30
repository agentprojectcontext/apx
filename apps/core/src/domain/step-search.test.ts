import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../db/db.ts";
import { tempDir } from "../testkit/platform.ts";
import { plan, recordingStore } from "../testkit/recording-store.ts";

test("tool call search finds words in decoded arguments, only in the given chats, and keeps exact matches", async () => {
  const home = tempDir("apx-step-search-");
  const db = openDb(home.path);
  try {
    const { store } = recordingStore(db);
    const chat = (title: string) => store.threads.create({ kind: "loose", title, agent_ids: ["superagent"] });
    const call = (threadId: string, callId: string, tool: string, args: Record<string, unknown>) => {
      const run = store.runs.create({
        thread_id: threadId,
        agent_id: "superagent",
        trigger: "user",
        input: { origin: { kind: "user" }, text: "go" },
        deadline_at: new Date(Date.now() + 60_000).toISOString(),
      });
      store.runs.beginStep(run.id, { call_id: callId, tool, args, effect: "none" });
      return run.id;
    };
    const mine = chat("Mine");
    const other = chat("Other");
    const build = call(mine.id, "c1", "shell", { command: "cd app\nnpm run build" });
    call(mine.id, "c2", "drive_open", { id: "1AbC-xy_Z9q" });
    call(mine.id, "c3", "drive_open", { note: "1AbC then xy_Z9q apart" });
    call(other.id, "c4", "shell", { command: "npm test" });

    const tools = (words: string[], chats: string[], exclude: string[] = []) =>
      store.runs.searchSteps(words, chats, 10, exclude).map((h) => `${h.tool} ${h.args}`);
    // A command's line breaks are stored escaped (`\nnpm`): the index reads the decoded text.
    assert.deepEqual(tools(["npm", "build"], [mine.id]), [
      `shell ${JSON.stringify({ command: "cd app\nnpm run build" })}`,
    ]);
    assert.equal(tools(["npm"], [mine.id, other.id]).length, 2);
    assert.deepEqual(tools(["npm"], [mine.id], [build]), []);
    // An id is found only as written, never from its pieces scattered in other arguments.
    assert.deepEqual(tools(["1AbC-xy_Z9q"], [mine.id]), [`drive_open ${JSON.stringify({ id: "1AbC-xy_Z9q" })}`]);
    assert.deepEqual(tools(["drive_open", "nothing-like-this"], [mine.id]), []);
  } finally {
    db.close();
    await home.remove();
  }
});

test("a tool call written again or deleted with its chat leaves no word index entry behind", async () => {
  const home = tempDir("apx-step-index-");
  const db = openDb(home.path);
  try {
    const { store } = recordingStore(db);
    const thread = store.threads.create({ kind: "loose", title: "Chat", agent_ids: ["superagent"] });
    const run = store.runs.create({
      thread_id: thread.id,
      agent_id: "superagent",
      trigger: "user",
      input: { origin: { kind: "user" }, text: "go" },
      deadline_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const indexed = () => Number(db.prepare("SELECT count(*) AS n FROM steps_n").get()?.n);
    store.runs.beginStep(run.id, { call_id: "c1", tool: "shell", args: { command: "first" }, effect: "none" });
    store.runs.beginStep(run.id, { call_id: "c1", tool: "shell", args: { command: "second" }, effect: "none" });
    assert.equal(indexed(), 1);
    assert.deepEqual(store.runs.searchSteps(["first"], [thread.id]), []);
    assert.equal(store.runs.searchSteps(["second"], [thread.id]).length, 1);
    store.threads.remove([thread.id]);
    assert.equal(indexed(), 0);
  } finally {
    db.close();
    await home.remove();
  }
});

test("a tool call follows its turn when two chats of one person are joined", async () => {
  const home = tempDir("apx-step-join-");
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
    const run = store.runs.create({
      thread_id: gone.id,
      agent_id: "superagent",
      trigger: "channel",
      input: { origin: { kind: "user" }, text: "go" },
      deadline_at: new Date(Date.now() + 60_000).toISOString(),
    });
    store.runs.beginStep(run.id, { call_id: "c1", tool: "shell", args: { command: "lavavajillas" }, effect: "none" });
    store.runs.setState(run, "completed");
    assert.equal(store.threads.joinChats("whatsapp", "5491100000000@s.whatsapp.net", "12345@lid"), "joined");
    assert.equal(store.runs.searchSteps(["lavavajillas"], [kept.id]).length, 1);
    assert.deepEqual(store.runs.searchSteps(["lavavajillas"], [gone.id]), []);
  } finally {
    db.close();
    await home.remove();
  }
});

test("a common word in many chats reads a bounded number of the newest calls", async () => {
  const home = tempDir("apx-step-bound-");
  const db = openDb(home.path);
  try {
    const { store, take } = recordingStore(db);
    const mine = store.threads.create({ kind: "loose", title: "Mine", agent_ids: ["superagent"] });
    const other = store.threads.create({ kind: "loose", title: "Other", agent_ids: ["superagent"] });
    const runIn = (threadId: string) =>
      store.runs.create({
        thread_id: threadId,
        agent_id: "superagent",
        trigger: "user",
        input: { origin: { kind: "user" }, text: "go" },
        deadline_at: new Date(Date.now() + 60_000).toISOString(),
      }).id;
    const old = runIn(mine.id);
    store.runs.beginStep(old, {
      call_id: "c0",
      tool: "browser_open",
      args: { url: "https://a.example" },
      effect: "none",
    });
    const busy = runIn(other.id);
    for (let i = 0; i < 500; i++) {
      store.runs.beginStep(busy, {
        call_id: `c${i}`,
        tool: "browser_open",
        args: { url: "https://b.example" },
        effect: "none",
      });
    }
    // Calls in chats the reader cannot see are skipped inside the index, so an older one of its own still shows.
    assert.equal(store.runs.searchSteps(["browser"], [mine.id]).length, 1);
    take();
    assert.equal(store.runs.searchSteps(["browser"], [mine.id, other.id], 10).length, 10);
    const [read] = take();
    assert.ok(read);
    // Driven from the word index, newest first; steps are read only for the bounded candidates, by id.
    const p = plan(db, read);
    assert.match(p, /SCAN \w+ VIRTUAL TABLE INDEX \d+:M/);
    assert.deepEqual(
      [...p.matchAll(/(?:SCAN|SEARCH) s\b.*$/gm)].map((m) => m[0]),
      ["SEARCH s USING INDEX sqlite_autoindex_steps_1 (id=?)"],
    );
  } finally {
    db.close();
    await home.remove();
  }
});
