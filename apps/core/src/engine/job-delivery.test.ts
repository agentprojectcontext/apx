import assert from "node:assert/strict";
import { test } from "node:test";
import { captureJobTask } from "../domain/job-task.ts";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

for (const stage of ["queue", "steered"] as const)
  for (const blocker of ["wait", "chain", "agent"] as const) {
    test(`a ${blocker} blocker added after a job result reaches the ${stage} holds delivery until the owner resumes`, async () => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let first = true;
      let seen = false;
      let taskId = "";
      const llm = scriptedLlm(async (req, { said, afterTool }) => {
        if (said.includes("Read saved result")) {
          seen = req.messages.some((m) => JSON.stringify(m.content).includes("saved-job-marker"));
          if (!afterTool)
            return callTool("close", "task_close", {
              task: taskId,
              state: "dropped",
              note: "Saved validation read without rerunning it.",
            });
          return say("Saved result read");
        }
        assert.ok(
          !req.messages.some((m) => JSON.stringify(m.content).includes("saved-job-marker")),
          "the waiting turn must not consume the result",
        );
        if (first) {
          first = false;
          entered.resolve();
          await release.promise;
          return stage === "steered"
            ? callTool("lookup", "tool_search", { names: ["task_list"] })
            : say("Current turn ended");
        }
        return say("Still waiting for the owner");
      });
      const env = await startCore({ llm });
      const { store, engine } = env.core;
      try {
        const taskThread = store.threads.create({ kind: "task", title: "Validate", agent_ids: [] });
        const task = store.tasks.create({
          title: "Validate",
          thread_id: taskThread.id,
          assignee: "vera",
          by: "owner",
          status: "doing",
        });
        taskId = task.id;
        const thread = store.threads.create({
          kind: "loose",
          title: task.title,
          task_id: task.id,
          agent_ids: ["vera"],
        });
        const active = engine.admit({
          thread_id: thread.id,
          agent_id: "vera",
          trigger: "user",
          origin: { kind: "user" },
          text: "Start the existing work",
        });
        await entered.promise;
        let queuedId: string | undefined;
        if (stage === "steered") {
          const started = engine.jobs.start({
            command: "echo saved-job-marker",
            cwd: env.home,
            thread_id: thread.id,
            agent_id: "vera",
            run_id: active.id,
            background: true,
          });
          await started.done;
          assert.equal(store.runs.list(thread.id).length, 1, "the result joined the active turn, not a second run");
        } else {
          const job = store.jobs.create({
            thread_id: thread.id,
            agent_id: "vera",
            run_id: active.id,
            cwd: env.home,
            title: "Validate",
            background: true,
            task_binding: captureJobTask(store, thread.id),
          });
          store.jobs.finish(job.id, "completed", 0);
          queuedId = engine.admit({
            thread_id: thread.id,
            agent_id: "vera",
            trigger: "system",
            origin: { kind: "job", job_id: job.id, command: job.title, state: "completed", exit_code: 0 },
            text: "saved-job-marker",
          }).id;
        }
        if (blocker === "wait") store.tasks.change(task.id, { awaits_owner: true }, "owner");
        else {
          const spent = store.runs.create({
            thread_id: thread.id,
            agent_id: "vera",
            trigger: "a2a_result",
            input: {
              origin: { kind: "terminal", terminal_id: "budget", command: "Validate", exit_code: 0 },
              text: "Already spent",
            },
            deadline_at: "2099-01-01T00:00:00Z",
          });
          store.runs.setState(spent, "completed");
          if (blocker === "chain") await env.client.call("agents.set_limits", { runs: 1, tokens: 0 });
          else await env.client.call("agents.set_agent_limits", { agent: "vera", limits: { runs: 1 } });
        }
        release.resolve();
        await waitFor(() => store.runs.get(active.id)?.state === "completed", "first turn finished");
        if (queuedId)
          await waitFor(
            () => store.runs.get(queuedId)?.state === "canceled",
            "queued result held before model execution",
          );
        assert.equal(llm.calls.length, stage === "queue" ? 1 : 2);
        assert.equal(store.tasks.get(task.id)?.awaits_owner, blocker === "wait");
        if (blocker !== "wait") assert.equal(store.threads.context(thread.id).kept, "vera");
        assert.equal(
          store.modelLog.list(thread.id).filter((m) => JSON.stringify(m.item).includes("saved-job-marker")).length,
          1,
        );
        store.tasks.change(task.id, { awaits_owner: false }, "owner");
        await env.client.call("agents.set_limits", { runs: 0, tokens: 0 });
        await env.client.call("agents.set_agent_limits", { agent: "vera", limits: null });
        const resumed = engine.admit({
          thread_id: thread.id,
          agent_id: "vera",
          trigger: "user",
          origin: { kind: "user" },
          text: "Read saved result without rerunning validation",
        });
        await waitFor(() => store.runs.get(resumed.id)?.state === "completed", "authorized turn completed");
        assert.equal(seen, true);
        assert.equal(store.tasks.get(task.id)?.state, "dropped");
        assert.equal(store.jobs.ofThread(thread.id, 10).length, 1);
      } finally {
        release.resolve();
        await env.core.close();
        await env.cleanup();
      }
    });
  }
