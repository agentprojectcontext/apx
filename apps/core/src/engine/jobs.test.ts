import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { createJobs } from "./jobs.ts";
import { startsAgain } from "./served-pages.ts";

for (const background of [false, true]) {
  test(`a synchronous start exception closes the job without a wake (background=${background})`, async () => {
    await using home = tempDir("apx-job-start-");
    const db = openDb(home.path);
    const bus = createBus();
    const store = createStore(db, bus);
    const events: string[] = [];
    bus.on((ev) => {
      if (ev.type === "job.updated") events.push(ev.job.state);
    });
    let wakes = 0;
    const jobs = createJobs({
      store,
      home: home.path,
      log: { info() {}, warn() {}, error() {} },
      admit: () => {
        wakes++;
        throw new Error("unexpected wake");
      },
      spawn: () => {
        throw new Error("Process launch unavailable");
      },
    });
    try {
      store.agents.upsert({
        id: "launcher",
        name: "Launcher",
        kind: "agent",
        role: "Helper",
        browser_profile: "isolated",
      });
      const thread = store.threads.create({ kind: "loose", title: "Commands", agent_ids: ["launcher"] });
      assert.throws(
        () =>
          jobs.start({ command: "echo hello", cwd: home.path, thread_id: thread.id, agent_id: "launcher", background }),
        /Command could not start: Process launch unavailable/,
      );
      assert.deepEqual(store.jobs.running(), []);
      const job = store.jobs.ofThread(thread.id, 10)[0];
      assert.ok(job);
      assert.equal(job.state, "failed");
      assert.equal(job.start_error, "Process launch unavailable");
      assert.ok(job.ended_at);
      assert.equal(job.pid, undefined);
      assert.equal(job.exit_code, undefined);
      assert.match(jobs.read(job.id).output, /could not start: Process launch unavailable/);
      assert.deepEqual(events, ["working", "failed"]);
      assert.equal(jobs.cancel(job.id), false);
      assert.equal(store.jobs.finish(job.id, "completed", 0), undefined);
      assert.equal(store.jobs.get(job.id)?.state, "failed");
      assert.equal(wakes, 0);
      const reopened = openDb(home.path);
      try {
        const persisted = createStore(reopened, createBus()).jobs.get(job.id);
        assert.equal(persisted?.start_error, "Process launch unavailable");
        assert.equal(persisted?.state, "failed");
        assert.equal(persisted?.ended_at, job.ended_at);
      } finally {
        reopened.close();
      }
    } finally {
      await jobs.stopAll();
      db.close();
    }
  });
}

test("an asynchronous launch error also retains its reason", async () => {
  await using home = tempDir("apx-job-async-start-");
  const db = openDb(home.path);
  const store = createStore(db, createBus());
  const jobs = createJobs({
    store,
    home: home.path,
    log: { info() {}, warn() {}, error() {} },
    admit: () => {
      throw new Error("unexpected wake");
    },
  });
  try {
    const thread = store.threads.create({ kind: "loose", title: "Commands", agent_ids: [] });
    const { done } = jobs.start({
      command: "echo hello",
      cwd: `${home.path}/missing`,
      thread_id: thread.id,
      background: false,
    });
    const final = await done;
    assert.equal(final.state, "failed");
    assert.match(final.start_error ?? "", /ENOENT/);
    assert.ok(final.ended_at);
    assert.deepEqual(store.jobs.running(), []);
  } finally {
    await jobs.stopAll();
    db.close();
  }
});

test("a valid command still starts and closes successfully", async () => {
  await using home = tempDir("apx-job-valid-");
  const db = openDb(home.path);
  const store = createStore(db, createBus());
  const jobs = createJobs({
    store,
    home: home.path,
    log: { info() {}, warn() {}, error() {} },
    admit: () => {
      throw new Error("unexpected wake");
    },
  });
  try {
    const thread = store.threads.create({ kind: "loose", title: "Commands", agent_ids: [] });
    const { job, done } = jobs.start({
      command: "echo hello",
      cwd: home.path,
      thread_id: thread.id,
      background: false,
    });
    assert.ok(job.pid);
    const final = await done;
    assert.equal(final.state, "completed");
    assert.equal(final.exit_code, 0);
    assert.equal(final.start_error, undefined);
    assert.ok(final.ended_at);
    assert.match(jobs.read(job.id).output, /hello/);
    assert.deepEqual(store.jobs.running(), []);
  } finally {
    await jobs.stopAll();
    db.close();
  }
});

test("a page an agent left running starts again with the next core; what was stopped or never served does not", async () => {
  await using home = tempDir("apx-job-pages-");
  const db = openDb(home.path);
  const store = createStore(db, createBus());
  const listening = new Set<number>();
  const core = () =>
    createJobs({
      store,
      home: home.path,
      log: { info() {}, warn() {}, error() {} },
      admit: () => {
        throw new Error("unexpected wake");
      },
      serves: { listens: async (pid) => listening.has(pid), looks: [1, 20, 60] },
    });
  const note = (id: string) => fs.existsSync(path.join(home.path, "jobs", `${id}.serves`));
  store.agents.upsert({ id: "maker", name: "Maker", kind: "agent", role: "Helper", browser_profile: "isolated" });
  const { id: thread_id } = store.threads.create({ kind: "loose", title: "Preview", agent_ids: ["maker"] });
  const first = core();
  const run = (command: string) =>
    first.start({ command, cwd: home.path, thread_id, agent_id: "maker", background: true }).job;
  const [page, stopped, quiet] = [run("sleep 61"), run("sleep 62"), run("sleep 63")];
  for (const j of [page, stopped]) listening.add(j.pid ?? 0);
  let second: ReturnType<typeof core> | undefined;
  try {
    await waitFor(() => note(page.id) && note(stopped.id));
    first.cancel(stopped.id);
    await waitFor(() => store.jobs.get(stopped.id)?.state === "canceled");
    await first.stopAll();
    assert.equal(store.jobs.get(quiet.id)?.state, "canceled");
    second = core();
    second.reconcile();
    await waitFor(() => store.jobs.running().length === 1 && store.jobs.running()[0]?.id !== page.id);
    const [again] = store.jobs.running();
    assert.deepEqual([again?.title, again?.cwd, again?.agent_id], ["sleep 61", home.path, "maker"]);
    assert.notEqual(store.jobs.get(page.id)?.state, "working");
  } finally {
    await first.stopAll();
    await second?.stopAll();
    db.close();
  }
});

test("only one plain command that serves is started again", () => {
  const again = ["python3 -m http.server 8763", "cd site && pnpm dev --port 3000", ".venv/bin/python visor.py"];
  const never = [
    "git push && pnpm dev",
    "rm -rf out; python3 -m http.server",
    "cloudflared tunnel --url http://localhost:3000",
    "ngrok http 3000",
    "node server.js > out.log",
    "node server.js $(date)",
  ];
  assert.deepEqual([...again, ...never].filter(startsAgain), again);
});
