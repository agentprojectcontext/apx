import assert from "node:assert/strict";
import { test } from "node:test";
import { stuckTrip } from "./breaker.ts";
import { STUCK_LIMITS } from "./limits.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const agent = "superagent";
const result = "smoke timed out waiting for its assignee";

function taskFixture(env: Awaited<ReturnType<typeof startCore>>) {
  const { store } = env.core;
  const root = store.threads.create({ kind: "task", title: "Verify candidate", agent_ids: [] });
  const task = store.tasks.create({
    title: root.title,
    thread_id: root.id,
    assignee: agent,
    by: "owner",
    status: "doing",
  });
  const thread = store.threads.create({ kind: "loose", title: root.title, task_id: task.id, agent_ids: [agent] });
  // Seed a prior milestone independently of when the fixture's turns are created.
  store.threads.mergeContext(root.id, { progress_at: new Date(0).toISOString() });
  const submit = () =>
    store.runs.create({
      thread_id: thread.id,
      agent_id: agent,
      trigger: "system",
      input: { origin: { kind: "go_on", mode: "reset" }, text: "Work on the candidate" },
      deadline_at: "2099-01-01T00:00:00.000Z",
    });
  for (let n = 1; n < STUCK_LIMITS.runs; n++) {
    store.tx(() => {
      const working = store.runs.setState(submit(), "working");
      const shown = store.messages.add({
        thread_id: thread.id,
        author: { kind: "agent", id: agent },
        parts: [],
        run_id: working.id,
      });
      store.runs.setState(store.runs.patch(working, { message_id: shown.id }), "completed");
    });
  }
  return { thread, submit };
}

test("a failed job result can be the last turn before the task really stalls", async () => {
  let received = 0;
  const env = await startCore({
    llm: scriptedLlm((req) => {
      if (req.messages.some((m) => String(m.content).includes(result))) received++;
      return say("Read the failure and kept the gate red.");
    }),
  });
  try {
    const { thread } = taskFixture(env);
    const { engine, store } = env.core;
    assert.equal(stuckTrip(store, thread.id), undefined);
    const start = (text: string) =>
      engine.jobs.start({
        command: `node -e "console.log('${text}'); process.exitCode = 1"`,
        cwd: env.home,
        thread_id: thread.id,
        agent_id: agent,
        background: true,
      });
    const failed = await start(result).done;
    assert.equal(failed.exit_code, 1);
    const { runs } = await env.settle(thread.id);
    assert.equal(runs.length, STUCK_LIMITS.runs);
    assert.equal(runs[0]?.state, "completed", "the wake must not count against its own admission");
    assert.equal(received, 1);
    assert.equal(store.jobs.get(failed.id)?.result_kept, undefined, "the result was delivered, not held");
    assert.equal(stuckTrip(store, thread.id)?.spent, String(STUCK_LIMITS.runs));

    const held = await start("another failing smoke").done;
    const snapshot = await env.client.call("threads.get", { thread: thread.id });
    assert.equal(snapshot.runs.length, STUCK_LIMITS.runs, "a new result cannot wake a task already at the limit");
    assert.equal(received, 1);
    assert.equal(store.jobs.get(held.id)?.result_kept, true);
    const notices = snapshot.messages.flatMap((m) => m.parts);
    assert.ok(
      notices.some((p) => p.type === "notice" && p.code === "breaker.paused" && p.vars?.variant === "progressRuns"),
    );
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a cancellation before execution does not count, but a cancellation after execution starts does", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Not needed")) });
  try {
    const { store } = env.core;
    const { thread, submit } = taskFixture(env);
    const queued = submit();
    assert.equal(stuckTrip(store, thread.id), undefined, "submitted work has not started");
    store.runs.setState(queued, "canceled");
    assert.equal(stuckTrip(store, thread.id), undefined, "a refused wake does not consume a turn");

    store.tx(() => {
      const working = store.runs.setState(submit(), "working");
      const shown = store.messages.add({
        thread_id: thread.id,
        author: { kind: "agent", id: agent },
        parts: [],
        run_id: working.id,
      });
      store.runs.setState(store.runs.patch(working, { message_id: shown.id }), "canceled");
    });
    assert.equal(stuckTrip(store, thread.id)?.spent, String(STUCK_LIMITS.runs));
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
