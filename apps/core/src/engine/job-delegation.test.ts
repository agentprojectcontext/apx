import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { publicJob } from "../domain/jobs.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { jobRunMayStart, keepJobResult } from "./job-authority.ts";
import { createJobs } from "./jobs.ts";
import { noticeTaskFailure, noticeTaskJobFailure } from "./task-failure.ts";

for (const scenario of ["ready", "owner", "closed", "reopened", "reassigned", "superseded", "canceled"] as const) {
  test(`a helper's job retains its task and delegated authority: ${scenario}`, async () => {
    await using home = tempDir("apx-job-delegation-");
    const db = openDb(home.path);
    const store = createStore(db, createBus());
    const child = new ChildProcess();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    let wakes = 0;
    const jobs = createJobs({
      store,
      home: home.path,
      log: { info() {}, warn() {}, error() {} },
      spawn: () => child,
      admit: () => {
        throw new Error("unexpected admission");
      },
      steer: () => {
        wakes++;
        return true;
      },
    });
    try {
      const taskThread = store.threads.create({ kind: "task", title: "Validate", agent_ids: [] });
      const task = store.tasks.create({
        title: "Validate",
        thread_id: taskThread.id,
        assignee: "lead",
        by: "owner",
        status: "doing",
      });
      const root = store.threads.create({ kind: "loose", title: "Validate", task_id: task.id, agent_ids: ["lead"] });
      const caller = store.runs.create({
        thread_id: root.id,
        agent_id: "lead",
        trigger: "user",
        input: { origin: { kind: "user" }, text: "Validate" },
        deadline_at: "2099-01-01T00:00:00Z",
      });
      const sub = store.threads.create({
        kind: "a2a",
        title: "Helper",
        parent_id: root.id,
        agent_ids: ["helper", "lead"],
      });
      const request = () =>
        store.runs.create({
          thread_id: sub.id,
          agent_id: "helper",
          trigger: "a2a",
          parent_run_id: caller.id,
          input: {
            origin: { kind: "agent", id: "lead", name: "Lead", thread_id: root.id, run_id: caller.id },
            text: "Validate once",
          },
          deadline_at: "2099-01-01T00:00:00Z",
        });
      const delegated = request();
      const started = jobs.start({
        command: "validate",
        cwd: home.path,
        thread_id: sub.id,
        run_id: delegated.id,
        agent_id: "helper",
        background: true,
      });
      assert.equal(started.job.task_binding?.task, task.id);
      assert.equal("task_binding" in publicJob(started.job), false);
      if (scenario === "owner") store.tasks.change(task.id, { awaits_owner: true }, "owner");
      if (scenario === "closed" || scenario === "reopened") store.tasks.change(task.id, { state: "done" }, "owner");
      if (scenario === "reopened") store.tasks.change(task.id, { state: "open" }, "owner");
      if (scenario === "reassigned") store.tasks.change(task.id, { assignee: "other" }, "owner");
      if (scenario === "superseded") request();
      if (scenario === "canceled") store.runs.setState(delegated, "canceled");
      child.stdout.emit("data", Buffer.from("helper-result"));
      child.emit("close", 1);
      const job = await started.done;
      assert.equal(wakes, scenario === "ready" ? 1 : 0);
      noticeTaskJobFailure(store, job);
      const notices = store.notifications.list({ unreadOnly: true, limit: 10 });
      const eligible = scenario === "ready" || scenario === "owner";
      assert.equal(notices.filter((n) => n.ref === `work:${task.id}`).length, eligible ? 1 : 0);
      if (eligible) assert.equal(notices[0]?.thread_id, root.id, "the owner's task receives its helper's failure");
      if (scenario === "ready") {
        const failed = store.runs.setState(delegated, "failed", "private diagnostic");
        assert.equal(
          noticeTaskFailure(store, failed),
          true,
          "a failed delegated turn is reported even though it cannot start more work",
        );
      }
      if (scenario === "owner") {
        keepJobResult(store, job, "helper-result");
        assert.equal(
          store.modelLog.list(sub.id).filter((m) => JSON.stringify(m.item).includes("helper-result")).length,
          1,
        );
        await jobs.stopAll();
        db.close();
        const reopened = openDb(home.path);
        try {
          const fresh = createStore(reopened, createBus());
          const saved = fresh.jobs.get(job.id);
          assert.ok(saved);
          assert.deepEqual(saved.task_binding, job.task_binding);
          keepJobResult(fresh, saved, "helper-result");
          assert.equal(
            fresh.modelLog.list(sub.id).filter((m) => JSON.stringify(m.item).includes("helper-result")).length,
            1,
            "restart does not duplicate a retained result",
          );
          const queued = fresh.runs.create({
            thread_id: sub.id,
            agent_id: "helper",
            trigger: "system",
            input: {
              origin: { kind: "job", job_id: saved.id, command: saved.title, state: "failed", exit_code: 1 },
              text: "helper-result",
            },
            deadline_at: "2099-01-01T00:00:00Z",
          });
          assert.equal(jobRunMayStart(fresh, queued), false);
          assert.equal(fresh.tasks.get(task.id)?.awaits_owner, true);
        } finally {
          reopened.close();
        }
      }
    } finally {
      child.emit("close", 1);
      await jobs.stopAll();
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (db.isOpen) db.close();
    }
  });
}
