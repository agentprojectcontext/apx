// From Home a project's task takes the work whatever else Home has running; only what the turn itself delegated holds
// it (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

type Env = Awaited<ReturnType<typeof startCore>>;

/** Another topic Home has going: a session it opened earlier, still working, and the owner's next message queued. */
function otherTopics(env: Env) {
  const store = env.core.store;
  const helper = store.threads.create({
    kind: "a2a",
    title: "Earlier topic",
    agent_ids: ["superagent"],
    parent_id: HOME_THREAD_ID,
  });
  const working = store.runs.create({
    thread_id: helper.id,
    agent_id: "superagent",
    trigger: "a2a",
    input: { origin: { kind: "user" }, text: "Earlier topic's work." },
    deadline_at: "9999-01-01T00:00:00Z",
  });
  store.runs.setState(working, "working");
  store.runs.create({
    thread_id: HOME_THREAD_ID,
    agent_id: "superagent",
    trigger: "user",
    state: "queued",
    input: { origin: { kind: "user" }, text: "Queued: what is on my agenda?" },
    deadline_at: "9999-01-01T00:00:00Z",
  });
}

async function homeHandoff(delegateFirst: boolean) {
  const folder = tempDir("apx-home-handoff-");
  fs.writeFileSync(path.join(folder.path, "AGENTS.md"), "# Northwind CRM\n");
  let env: Env | undefined;
  let project = "";
  const llm = scriptedLlm((req, { said }) => {
    if (said.includes("Work on this task.")) return say("Working on it.");
    if (said.includes("Queued:") || said.includes("Research the pipeline")) return say("Done.");
    const tools = req.messages.filter((m) => m.role === "tool");
    if (!tools.length && env) otherTopics(env);
    if (delegateFirst && !tools.length)
      return callTool("research", "delegate", {
        worker: { name: "Pipeline research", instructions: "Research the pipeline; do not delegate." },
        task: "Research the pipeline",
        wait_s: 60,
      });
    if (tools.length === (delegateFirst ? 1 : 0))
      return callTool("handoff", "task_create", {
        title: "Fix the CRM pipeline stages",
        description: "The stages skip Qualified.",
        goal: "Deals move through every stage",
        assignee: "superagent",
        project,
      });
    return say(String(tools.at(-1)?.content));
  });
  env = await startCore({ llm });
  try {
    project = (await env.client.call("projects.register", { path: folder.path, init: true })).project.id;
    const sent = await env.client.call("threads.send", {
      thread: HOME_THREAD_ID,
      text: "The CRM pipeline skips a stage, pasalo a una tarea del proyecto.",
    });
    await waitFor(() => Boolean(env?.core.store.runs.get(sent.run.id)?.ended_at), "Home's turn ends");
    return env.core.store.runs.steps(sent.run.id).find((s) => s.call_id === "handoff");
  } finally {
    await env.core.close();
    await env.cleanup();
    await folder.remove();
  }
}

test("from Home a project's task takes the work while another topic's session works and a message waits", async () => {
  const step = await homeHandoff(false);
  assert.equal(step?.state, "ok", step?.result);
  assert.match(step?.result ?? "", /Execution transferred/);
});

test("from Home a turn that already delegated still cannot hand its work to a task", async () => {
  const step = await homeHandoff(true);
  assert.equal(step?.state, "error");
  assert.match(step?.result ?? "", /already delegated work in this turn/);
});
