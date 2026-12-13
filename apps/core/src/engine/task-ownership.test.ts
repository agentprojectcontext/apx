// One agent owns a task from start to delivery: its creator says what to solve, not how or who; help and reviews
// come back to the owner of the task, who decides (DECISIONS.md#d-295).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { LlmRequest } from "../providers/llm.ts";
import { type TempDir, tempDir, waitFor } from "../testkit/platform.ts";
import { agentTools } from "../tools/agents.ts";
import { taskTools } from "../tools/tasks.ts";
import { callTool, inputOrEnd, say, scriptedLlm, startCore } from "./testkit.ts";

const agents: Record<string, string> = {};
let project = "";

/** The task id this request is about, as its task block names it. */
const taskIn = (req: LlmRequest) => /Task (task_\w+):/.exec(JSON.stringify(req.messages))?.[1] ?? "";
/** Tool results since the turn's last user message: which step of a scripted turn this is. */
const stepOf = (req: LlmRequest) => {
  const from = req.messages.findLastIndex((m) => m.role === "user");
  return req.messages.slice(from).filter((m) => m.role === "tool");
};

const llm = scriptedLlm((req, { system, said, afterTool }) => {
  if (system.startsWith("You are Probe")) return say("The voice gate is in services/voice.ts, line 40.");
  if (system.startsWith("You are Quinn")) return say("Blocked: the empty state has no copy.");
  if (system.startsWith("You are Lead")) {
    const pass = /pass (task_\w+) to Quinn/.exec(said);
    if (pass)
      return afterTool ? say("Passed.") : callTool("owner", "task_update", { task: pass[1], assignee: agents.Quinn });
    const task = taskIn(req);
    const done = stepOf(req);
    if (said.includes("A report, not a verdict")) {
      if (done.length === 0) return callTool("tag", "shell", { command: "rm -rf scratch" });
      if (done.length === 1)
        return callTool("close", "task_close", {
          task,
          state: "done",
          note: "Added the empty-state copy and checked voice on the test build.",
        });
      return say("Delivered.");
    }
    const plan = [
      () => callTool("pass", "task_update", { task, assignee: agents.Quinn }),
      () =>
        callTool("help", "delegate", {
          worker: { name: "Probe", instructions: "Find where the voice gate is and report the path." },
          task: "Find the voice gate.",
          wait_s: 60,
        }),
      () => callTool("review", "task_update", { task, status: "review", reviewer: agents.Quinn }),
    ];
    return plan[done.length]?.() ?? say("In review.");
  }
  if (said === "file the later fix for the lead")
    return afterTool
      ? say("Filed.")
      : callTool("later", "task_create", {
          title: "Later fix",
          assignee: agents.Lead,
          project,
          goal: "Fixed later",
          description: "Fix it later.",
          start_at: "2200-01-01",
        });
  if (said === "hand the voice fix to the lead")
    return afterTool
      ? say("Handed on.")
      : callTool("brief", "task_create", {
          title: "Voice works on every computer",
          assignee: agents.Lead,
          project,
          goal: "Voice works on Windows and Linux too",
          description: "- Need: voice is blocked outside the Mac\n- Lead coordinates: Quinn does QA, in three stages",
        });
  return afterTool ? say("Handed on.") : say("ok");
});

let env: Awaited<ReturnType<typeof startCore>>;
let repo: TempDir;
before(async () => {
  env = await startCore({ llm, inputWaits: { turn: 30_000, external: 30_000 } });
  repo = tempDir("apx-ownership-");
  fs.mkdirSync(path.join(repo.path, ".apx", "agents"), { recursive: true });
  fs.mkdirSync(path.join(repo.path, "scratch"));
  fs.writeFileSync(
    path.join(repo.path, ".apx", "agents", "lead.md"),
    "---\nname: Lead\nrole: Lead orchestrator\norchestrator: true\n---\n\nBreak each goal into tasks and assign them.\n",
  );
  fs.writeFileSync(
    path.join(repo.path, ".apx", "agents", "quinn.md"),
    "---\nname: Quinn\nrole: QA\n---\n\nYou test.\n",
  );
  project = (await env.client.call("projects.register", { path: repo.path })).project.id;
  for (const a of (await env.client.call("agents.list", {})).agents) agents[a.name] = a.id;
});
after(async () => {
  await env.core.close();
  await env.cleanup();
  await repo.remove();
});

test("a brief says what to solve; its agent delivers it, help and QA come back, and a permission still holds", async () => {
  const { store } = env.core;
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: chat.id, text: "hand the voice fix to the lead" });
  const voice = () => store.tasks.list({ limit: 50 }).find((t) => t.title.startsWith("Voice"));
  await waitFor(() => Boolean(voice() && store.threads.byTask(voice()?.id ?? "").length), "the task starts");

  // The creator is told what a brief holds, and not to hand out the way.
  const creator = llm.calls.find((c) => String(c.messages[0]?.content).startsWith("You are") && c.tools.length);
  // Both are found through tool_search, which loads them with these descriptions (DECISIONS.md#d-309).
  assert.ok(creator, "the creator ran");
  const own = [...taskTools(store, ""), ...agentTools(store)];
  const tool = (name: string) => own.find((t) => t.name === name)?.description ?? "";
  assert.match(
    tool("task_create"),
    /the need, result, context, real limits, how done is checked; not how, who does what or reviews, unless the owner said/,
  );
  assert.match(tool("delegate"), /not how or who, unless the owner said/);
  assert.doesNotMatch(tool("delegate"), /a method that works/);

  const task = voice();
  assert.ok(task);
  const input = await inputOrEnd(env.client, store.threads.byTask(task.id)[0]?.id ?? "");
  assert.equal(input?.tool, "shell", "the delete after the review still waits for the owner");

  // The executor read the brief's split of roles as a suggestion, and that the task is its own to deliver.
  const first = llm.calls.find((c) => String(c.messages[0]?.content).startsWith("You are Lead"));
  const read = JSON.stringify(first?.messages);
  assert.match(
    read,
    /split of roles, stages or reviews the brief sets are .+'s suggestion unless the owner's own words/,
  );
  assert.match(read, /Do the work yourself, also when you lead a team: implement, test, fix and deliver it here/);
  assert.match(read, /No review is required/);

  // Handing the whole task to QA is refused; the worker's atomic help came back to the lead.
  const lead = store.threads.byTask(task.id).find((t) => t.agent_ids[0] === agents.Lead);
  assert.ok(lead);
  const results = JSON.stringify(store.messages.list(lead.id, 100));
  assert.match(results, /this task is yours to deliver; do its work here/);
  assert.match(results, /services\/voice\.ts/);
  assert.equal(store.tasks.get(task.id)?.assignee, agents.Lead);

  // QA's "Blocked" came back as findings, not a stop: the task went back to the lead, still open and its own.
  const back = llm.calls.find((c) => /A report, not a verdict/.test(JSON.stringify(c.messages.at(-1))));
  assert.ok(back, "the lead got the review as a report");
  assert.match(JSON.stringify(back?.messages.at(-1)), /Blocked: the empty state has no copy/);

  // A permission is not lifted by any review: the owner's no keeps the folder, and the lead goes on and delivers.
  await env.client.call("runs.respond", { input: input?.id ?? "", decision: "deny" });
  await waitFor(() => store.tasks.get(task.id)?.state === "done", "the lead closes its task");
  assert.ok(fs.existsSync(path.join(repo.path, "scratch")));
  const closed = store.tasks.get(task.id);
  assert.equal(closed?.assignee, agents.Lead);
  assert.equal(
    store.tasks.events(task.id).findLast((e) => e.data.state === "done")?.by,
    agents.Lead,
    "the one who did it closes it",
  );
});

test("the owner's own words still move a task its agent was given to another agent", async () => {
  const { store } = env.core;
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: chat.id, text: "file the later fix for the lead" });
  await env.settle(chat.id);
  const later = (await env.client.call("tasks.list", { project })).tasks.find((t) => t.title === "Later fix");
  assert.ok(later);
  assert.equal(later.created_by, "superagent");
  const own = await env.client.call("threads.create", {
    kind: "loose",
    agent_id: agents.Lead ?? "",
    project_id: project,
  });
  await env.client.call("threads.send", { thread: own.id, text: `pass ${later.id} to Quinn` });
  await env.settle(own.id);
  assert.equal(store.tasks.get(later.id)?.assignee, agents.Quinn);
});
