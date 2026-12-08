import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ProviderError } from "../providers/types.ts";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

for (const kind of ["auth", "quota"] as const) {
  test(`a task's ${kind} failure reaches the tray even while its background work is pending`, async () => {
    const llm = scriptedLlm((req) => {
      env.core.store.jobs.create({
        thread_id: req.cacheKey ?? "",
        agent_id: "vera",
        title: "Validate the change",
        cwd: env.home,
        background: true,
      });
      env.core.store.notifications.add({
        kind: "run",
        title: "Earlier work",
        thread_id: req.cacheKey,
        ref: req.cacheKey,
      });
      throw new ProviderError(kind, kind === "auth" ? "fake: sign-in required" : "fake: usage limit reached");
    });
    const env = await startCore({ llm });
    try {
      const task = await env.client.call("tasks.create", {
        title: "Validate the change",
        description: "Check the change and report the result.",
        assignee: "vera",
      });
      const session = await waitFor(() => env.core.store.threads.byTask(task.id)[0], "task session");
      await env.settle(session.id);
      const notices = env.core.store.notifications.list({ unreadOnly: false, limit: 100 });
      const notice = notices.find((n) => n.kind === "run" && n.ref === `work:${task.id}`);
      assert.ok(notice, "the task's own failure is told independently of generic chat/provider notices");
      assert.equal(notice.title, task.title);
      assert.equal(notice.thread_id, session.id);
      assert.equal(notice.level, "error");
      assert.ok(notice.body);
      assert.equal(
        env.core.store.notifications
          .list({ unreadOnly: true, limit: 100 })
          .filter((n) => n.thread_id === session.id && n.kind === "run").length,
        1,
        "task failure replaces any earlier generic turn notice",
      );
      const run = env.core.store.runs.list(session.id, 1)[0];
      assert.ok(run);
      env.core.store.notifications.read([notice.id]);
      env.core.bus.emit({ type: "run.updated", run });
      assert.equal(
        env.core.store.notifications.list({ unreadOnly: false, limit: 100 }).filter((n) => n.ref === notice.ref).length,
        1,
        "a repeated end event does not notify again after reading",
      );
      assert.equal(llm.calls.length, 1, "reporting does not retry a failed validation or model call");
      assert.equal(env.core.store.tasks.get(task.id)?.state, "open");
      assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, false);
      await env.client.call("tasks.close", { task: task.id, state: "dropped" });
      assert.ok(env.core.store.notifications.get(notice.id)?.read_at, "closing the task clears its failure notice");
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}

for (const state of ["failed", "canceled"] as const) {
  test(`background work that is ${state} is told without starting work or changing an owner wait`, async () => {
    const llm = scriptedLlm(() => say("Must not run"));
    const env = await startCore({ llm });
    const store = env.core.store;
    try {
      for (const awaits_owner of [false, true]) {
        const taskThread = store.threads.create({ kind: "task", title: "Check the build", agent_ids: [] });
        const task = store.tasks.create({
          title: "Check the build",
          thread_id: taskThread.id,
          assignee: "vera",
          by: "owner",
          status: "doing",
        });
        store.tasks.change(task.id, { awaits_owner }, "owner");
        const thread = store.threads.create({
          kind: "loose",
          title: task.title,
          agent_ids: ["vera"],
          task_id: task.id,
        });
        const job = store.jobs.create({
          thread_id: thread.id,
          agent_id: "vera",
          title: "Check",
          cwd: env.home,
          background: true,
        });
        const before = store.tasks.get(task.id);
        store.jobs.finish(job.id, state, state === "failed" ? 1 : undefined);
        const notice = store.notifications
          .list({ unreadOnly: true, limit: 100 })
          .find((n) => n.ref === `work:${task.id}`);
        assert.ok(notice);
        assert.equal(notice.thread_id, thread.id);
        assert.match(notice.body, state === "failed" ? /Falló/ : /interrumpió/);
        assert.deepEqual(store.tasks.get(task.id), before, "a command's exit does not change task state or approvals");
        assert.equal(store.jobs.finish(job.id, state), undefined, "a duplicate end is ignored");
        assert.equal(
          store.notifications.list({ unreadOnly: false, limit: 100 }).filter((n) => n.ref === notice.ref).length,
          1,
        );
        assert.equal(store.runs.list(thread.id, 10).length, 0);
      }
      assert.equal(llm.calls.length, 0);
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}

test("a real failed background command is reported before the model can answer its result", async () => {
  let resultSeen = false;
  const llm = scriptedLlm((req, { afterTool }) => {
    if (req.messages.some((m) => String(m.content).includes("<job_output"))) {
      resultSeen = true;
      throw new ProviderError("auth", "fake: sign-in required");
    }
    if (!afterTool)
      return callTool("validation", "shell", { command: "echo validation-failed; exit 1", background: true });
    return say("The validation is running.");
  });
  const env = await startCore({ llm });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Validate once",
      description: "Run validation once and report its outcome.",
      assignee: "vera",
    });
    const thread = await waitFor(() => env.core.store.threads.byTask(task.id)[0], "task session");
    await waitFor(
      () =>
        env.core.store.notifications.list({ unreadOnly: true, limit: 100 }).some((n) => n.ref === `work:${task.id}`),
      "command failure in tray",
    );
    await waitFor(() => resultSeen, "agent received the result without an owner message");
    await env.settle(thread.id);
    const jobs = env.core.store.jobs.ofThread(thread.id, 10);
    assert.equal(jobs.length, 1, "neither the command nor its validation is retried");
    assert.equal(jobs[0]?.exit_code, 1);
    const notices = env.core.store.notifications
      .list({ unreadOnly: false, limit: 100 })
      .filter((n) => n.ref === `work:${task.id}`);
    assert.equal(notices.length, 1, "the model failure updates the task's existing notice");
    assert.equal(env.core.store.runs.list(thread.id, 10).filter((r) => r.trigger === "user").length, 1);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("restart reconciliation reports interrupted background work once without releasing its owner wait", async () => {
  const llm = scriptedLlm(() => say("Must not run"));
  const first = await startCore({ llm });
  const store = first.core.store;
  const taskThread = store.threads.create({ kind: "task", title: "Check the build", agent_ids: [] });
  const task = store.tasks.create({
    title: "Check the build",
    thread_id: taskThread.id,
    assignee: "vera",
    by: "owner",
    status: "doing",
  });
  store.tasks.change(task.id, { awaits_owner: true }, "owner");
  const thread = store.threads.create({ kind: "loose", title: task.title, agent_ids: ["vera"], task_id: task.id });
  const job = store.jobs.create({
    thread_id: thread.id,
    agent_id: "vera",
    title: "Check",
    cwd: first.home,
    background: true,
  });
  fs.mkdirSync(path.join(first.home, "jobs"), { recursive: true });
  await first.core.close();
  const second = await startCore({ llm, home: first.home });
  try {
    await waitFor(() => second.core.store.jobs.get(job.id)?.state === "failed", "restart reconciled the job");
    assert.equal(second.core.store.tasks.get(task.id)?.awaits_owner, true);
    assert.equal(
      second.core.store.notifications.list({ unreadOnly: true, limit: 100 }).filter((n) => n.ref === `work:${task.id}`)
        .length,
      1,
    );
    assert.equal(second.core.store.runs.list(thread.id, 10).length, 0);
    assert.equal(llm.calls.length, 0);
  } finally {
    await second.core.close();
    await first.cleanup();
  }
});

test("successful, foreground, closed and former-assignee jobs do not raise task failure notices", async () => {
  const llm = scriptedLlm(() => say("Must not run"));
  const env = await startCore({ llm });
  const store = env.core.store;
  try {
    for (const scenario of ["success", "foreground", "closed", "reassigned", "loose"] as const) {
      const taskThread = store.threads.create({ kind: "task", title: "Check the build", agent_ids: [] });
      const task = store.tasks.create({
        title: "Check the build",
        thread_id: taskThread.id,
        assignee: "vera",
        by: "owner",
        status: "doing",
      });
      if (scenario === "closed") store.tasks.change(task.id, { state: "done" }, "owner");
      if (scenario === "reassigned") store.tasks.change(task.id, { assignee: "superagent" }, "owner");
      const thread = store.threads.create({
        kind: "loose",
        title: "Check",
        agent_ids: ["vera"],
        ...(scenario !== "loose" ? { task_id: task.id } : {}),
      });
      const job = store.jobs.create({
        thread_id: thread.id,
        agent_id: "vera",
        title: "Check",
        cwd: env.home,
        background: scenario !== "foreground",
      });
      store.jobs.finish(job.id, scenario === "success" ? "completed" : "failed", scenario === "success" ? 0 : 1);
    }
    assert.equal(
      store.notifications.list({ unreadOnly: false, limit: 100 }).filter((n) => n.ref?.startsWith("work:")).length,
      0,
    );
    assert.equal(llm.calls.length, 0);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
