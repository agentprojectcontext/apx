import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore, type Store } from "../domain/store.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { scratchDir } from "../tools/folders.ts";
import { createScratchSweep, planSweep, SCRATCH, storeScratchState } from "./scratch-sweep.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const DAY = 86_400_000;
/** Tests set ages with the modification time; the status change time is the real clock's. */
const mtime = { changed: (st: fs.Stats) => st.mtimeMs };

function setup() {
  const home = tempDir("apx-scratch-sweep-");
  const db = openDb(home.path);
  const store = createStore(db, createBus());
  const root = path.join(home.path, "scratch");
  fs.mkdirSync(root);
  const sweep = createScratchSweep({ root, state: storeScratchState(store), ...mtime });
  return { home, db, store, root, sweep };
}

/** Writes a file under `dir`, last changed `daysAgo`, with the folders on its way just as old. */
function put(dir: string, rel: string, daysAgo: number, text = "x") {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const at = new Date(Date.now() - daysAgo * DAY);
  for (let p = file; p.length >= dir.length; p = path.dirname(p)) fs.utimesSync(p, at, at);
}

const chat = (store: Store, o: { parent_id?: string } = {}) =>
  store.threads.create({ kind: "loose", title: "Chat", agent_ids: ["superagent"], ...o });

function runIn(store: Store, threadId: string) {
  return store.runs.create({
    thread_id: threadId,
    agent_id: "superagent",
    trigger: "user",
    input: { origin: { kind: "user" }, text: "go" },
    deadline_at: new Date(Date.now() + DAY).toISOString(),
  });
}

test("a chat's temp folder loses what nothing changed in for the window, and keeps the rest", async (t) => {
  const { home, db, store, root, sweep } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const dir = path.join(root, chat(store).id);
  put(dir, "panel-proof-a/node_modules/x/index.js", 5);
  put(dir, "notes.txt", 5);
  // Its folder looks old, but a file deep inside changed yesterday.
  put(dir, "runtime/src/app.ts", 5);
  put(dir, "runtime/src/new.ts", 1);
  fs.utimesSync(path.join(dir, "runtime"), new Date(Date.now() - 5 * DAY), new Date(Date.now() - 5 * DAY));
  put(dir, "fresh.txt", 0);
  put(root, "mcp/server/state.json", 30);

  const r = await sweep.sweep(new Date());

  assert.equal(r.removed, 2);
  assert.ok(r.freed_bytes > 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["fresh.txt", "runtime"]);
  assert.ok(fs.existsSync(path.join(root, "mcp/server/state.json")), "the MCP servers' folder stays");
  assert.deepEqual(fs.readdirSync(root).sort(), [path.basename(dir), "mcp"].sort(), "nothing is left half-removed");
});

test("nothing is removed from a folder while a turn of its chat, or of a sub-chat sharing it, runs", async (t) => {
  const { home, db, store, root, sweep } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const top = chat(store);
  const sub = chat(store, { parent_id: top.id });
  const dir = scratchDir(store, home.path, sub);
  assert.equal(path.basename(dir), top.id, "a sub-chat works in its top chat's folder");
  put(path.join(root, top.id), "old.txt", 10);
  const run = runIn(store, sub.id);

  assert.equal((await sweep.sweep(new Date())).removed, 0);
  assert.ok(fs.existsSync(path.join(root, top.id, "old.txt")));

  store.runs.setState(run, "completed");
  assert.equal((await sweep.sweep(new Date())).removed, 1);
  assert.equal(fs.existsSync(path.join(root, top.id)), false, "the emptied folder goes too");
});

test("an archived chat's folder goes whole once nothing in it changed for the window; a deleted chat's at once", async (t) => {
  const { home, db, store, root, sweep } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const archived = chat(store);
  const justArchived = chat(store);
  const deleted = chat(store);
  const kept = chat(store);
  put(path.join(root, archived.id), "old.txt", 10);
  for (const c of [justArchived, deleted, kept]) put(path.join(root, c.id), "today.txt", 0);
  store.threads.arrange(archived.id, { archived: true });
  store.threads.arrange(justArchived.id, { archived: true });

  await sweep.sweep(new Date());
  // Archiving alone takes nothing: the owner may unarchive it or want a file back.
  assert.deepEqual(fs.readdirSync(root).sort(), [justArchived.id, deleted.id, kept.id].sort());
  fs.rmSync(path.join(root, justArchived.id), { recursive: true });

  store.threads.remove([deleted.id]);
  await sweep.deleted([deleted.id]);
  assert.deepEqual(fs.readdirSync(root), [kept.id]);

  // A chat that still exists (its deletion rolled back) keeps its folder.
  await sweep.deleted([kept.id]);
  assert.deepEqual(fs.readdirSync(root), [kept.id]);
});

test("a folder no chat is named after goes whole once nothing in it changed for the window", async (t) => {
  const { home, db, store, root, sweep } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  put(root, "th_gone/build/out.bin", 10);
  put(root, "th_recent/a/b.txt", 10);
  put(root, "th_recent/a/c.txt", 0);
  put(root, "loose.log", 10);

  const plan = await planSweep(root, storeScratchState(store), Date.now(), mtime);
  assert.deepEqual(plan.map((r) => path.basename(r.path)).sort(), ["loose.log", "th_gone"]);
  assert.ok(plan.every((r) => r.why === "idle" && (r.bytes ?? 0) > 0));

  await sweep.sweep(new Date());
  assert.deepEqual(fs.readdirSync(root), ["th_recent"]);
});

test("a link in a temp folder is removed, never what it points to", async (t) => {
  const { home, db, store, root, sweep } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const outside = path.join(home.path, "outside");
  put(outside, "precious.txt", 10);
  const dir = path.join(root, chat(store).id);
  fs.mkdirSync(dir);
  const link = path.join(dir, "link");
  fs.symlinkSync(outside, link, "junction");
  const old = new Date(Date.now() - 10 * DAY);
  fs.lutimesSync(link, old, old);

  await sweep.sweep(new Date());
  assert.equal(fs.existsSync(link), false);
  assert.ok(fs.existsSync(path.join(outside, "precious.txt")));
});

test("a linked scratch root is never swept", async (t) => {
  const { home, db, store, root } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const outside = path.join(home.path, "outside");
  const orphan = "th_gone";
  put(outside, `${orphan}/kept.txt`, 10);
  fs.symlinkSync(outside, `${root}-linked`, "junction");
  const sweep = createScratchSweep({ root: `${root}-linked`, state: storeScratchState(store), ...mtime });

  await sweep.deleted([orphan]);
  assert.equal((await sweep.sweep(new Date())).removed, 0);
  assert.equal(fs.readFileSync(path.join(outside, orphan, "kept.txt"), "utf8"), "x");
});

test("a sweep leaves an entry alone if its parent changed after planning", async (t) => {
  const { home, db, store, root } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const dir = path.join(root, chat(store).id);
  const outside = path.join(home.path, "outside");
  put(dir, "same-name.txt", 10);
  put(outside, "same-name.txt", 10, "kept");
  const state = storeScratchState(store);
  let reads = 0;
  const sweep = createScratchSweep({
    root,
    ...mtime,
    state: {
      ...state,
      busy: () => {
        if (++reads === 2) {
          fs.renameSync(dir, path.join(home.path, "original"));
          fs.symlinkSync(outside, dir, "junction");
        }
        return state.busy();
      },
    },
  });

  assert.equal((await sweep.sweep(new Date())).removed, 0);
  assert.equal(fs.readFileSync(path.join(outside, "same-name.txt"), "utf8"), "kept");
});

test("a copy that kept old modification times still counts as new by default", async (t) => {
  const { home, db, store, root } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  const dir = path.join(root, chat(store).id);
  // As `cp -a` leaves it: old modification times, a status change of now.
  put(dir, "copied/package.json", 30);
  assert.deepEqual(await planSweep(root, storeScratchState(store), Date.now()), []);
  assert.equal((await planSweep(root, storeScratchState(store), Date.now() + SCRATCH.keepMs + DAY)).length, 1);
});

test("a removal cut short is finished on the next sweep, and the check runs on the office clock", async (t) => {
  const { home, db, store, root, sweep } = setup();
  t.after(async () => {
    db.close();
    await home.remove();
  });
  put(root, ".removing-left/x/y.txt", 0);
  const dir = path.join(root, chat(store).id);
  put(dir, "old.txt", 4);

  assert.equal(sweep.check.everyMs, SCRATCH.everyMs);
  await sweep.check.run(new Date());
  assert.deepEqual(fs.readdirSync(root), []);
});

test("deleting a chat through the core removes its temp folder", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Done")) });
  try {
    const t = await env.client.call("threads.create", { kind: "loose", title: "Chat", agent_id: "superagent" });
    const dir = scratchDir(env.core.store, env.home, t);
    put(dir, "download.zip", 0);
    await env.client.call("threads.delete", { thread: t.id });
    await waitFor(() => !fs.existsSync(dir), "the deleted chat's temp folder to go");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
