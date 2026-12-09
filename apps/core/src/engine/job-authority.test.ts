import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { jobRunMayStart } from "./job-authority.ts";
import { createJobs } from "./jobs.ts";

for (const scenario of [
  "ready",
  "owner",
  "approval",
  "closed",
  "reassigned",
  "review",
  "proposed",
  "reopened",
  "roundtrip",
] as const) {
  test(`a background result respects ${scenario} at both wake and execution`, async () => {
    await using home = tempDir("apx-job-authority-");
    const db = openDb(home.path);
    const store = createStore(db, createBus());
    const child = new ChildProcess();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    let wakes = 0;
    let steers = 0;
    const jobs = createJobs({
      store,
      home: home.path,
      log: { info() {}, warn() {}, error() {} },
      admit: () => {
        wakes++;
        throw new Error("unexpected admission");
      },
      steer: () => {
        steers++;
        return true;
      },
      spawn: () => child,
    });
    try {
      const taskThread = store.threads.create({ kind: "task", title: "Validate", agent_ids: [] });
      const task = store.tasks.create({
        title: "Validate",
        thread_id: taskThread.id,
        assignee: "worker",
        by: "owner",
        status: "doing",
      });
      const thread = store.threads.create({
        kind: "loose",
        title: "Validate",
        task_id: task.id,
        agent_ids: ["worker"],
      });
      const started = jobs.start({
        command: "validate",
        cwd: home.path,
        thread_id: thread.id,
        agent_id: "worker",
        background: true,
      });
      const queued = store.runs.create({
        thread_id: thread.id,
        agent_id: "worker",
        trigger: "system",
        deadline_at: "2099-01-01T00:00:00.000Z",
        input: {
          origin: { kind: "job", job_id: started.job.id, command: "validate", state: "failed", exit_code: 1 },
          text: "validation output",
        },
      });
      if (scenario === "reopened") {
        store.tasks.change(task.id, { state: "done" }, "owner");
        store.tasks.change(task.id, { state: "open" }, "owner");
      }
      if (scenario === "roundtrip") {
        store.tasks.change(task.id, { assignee: "other" }, "owner");
        store.tasks.change(task.id, { assignee: "worker" }, "owner");
      }
      if (scenario === "owner") store.tasks.change(task.id, { awaits_owner: true }, "owner");
      if (scenario === "closed") store.tasks.change(task.id, { state: "done" }, "owner");
      if (scenario === "reassigned") store.tasks.change(task.id, { assignee: "other" }, "owner");
      if (scenario === "review") store.tasks.change(task.id, { status: "review" }, "owner");
      if (scenario === "proposed") store.tasks.change(task.id, { proposed: true }, "owner");
      if (scenario === "approval")
        store.inputs.create({
          thread_id: thread.id,
          agent_id: "worker",
          run_id: queued.id,
          kind: "confirm",
          call_id: "approval",
          prompt: "Approve a change",
          waitMs: 60_000,
        });
      const before = store.tasks.get(task.id);
      child.stdout.emit("data", Buffer.from("validation output"));
      child.emit("close", 1);
      const final = await started.done;
      assert.equal(final.state, "failed");
      assert.equal(steers, scenario === "ready" ? 1 : 0);
      assert.equal(wakes, 0);
      assert.deepEqual(
        store.tasks.get(task.id),
        before,
        "delivering a result never clears a wait or changes authority",
      );
      assert.equal(jobRunMayStart(store, queued), scenario === "ready", "queued results recheck current authority");
      assert.match(jobs.read(final.id).output, /validation output/);
      if (scenario !== "ready")
        assert.ok(
          store.modelLog.list(thread.id).some((m) => JSON.stringify(m.item).includes("validation output")),
          "the result remains available for a later authorized turn",
        );
      if (scenario === "ready") {
        store.tasks.change(task.id, { awaits_owner: true }, "owner");
        assert.equal(jobRunMayStart(store, queued), false, "a wait added after wake is still honored");
      }
    } finally {
      child.emit("close", 1);
      await jobs.stopAll();
      child.stdout?.destroy();
      child.stderr?.destroy();
      db.close();
    }
  });
}
