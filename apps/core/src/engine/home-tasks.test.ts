// From Home a task is a project's work, or one the owner asked for in words, or a dated reminder; a project's task
// they did not ask apart waits on its card. A project's chat keeps its way (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { type TempDir, tempDir, waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

let project = "";
/** What the super-agent calls for each thing the owner says: the task it reaches for. */
const reaches: Record<string, () => Record<string, unknown>> = {
  "revisá la factura de Northwind": () => ({ title: "Check the Northwind invoice", description: "Recount it." }),
  "creá una tarea para llamar al contador": () => ({ title: "Call the accountant", description: "About the taxes." }),
  "revisá el pipeline del CRM": () => ({
    title: "Check the CRM pipeline",
    description: "Stages skip Qualified.",
    goal: "Every stage is used",
    assignee: "superagent",
    project,
  }),
  "revisá los filtros del CRM": () => ({
    title: "Check the CRM filters",
    description: "They miss closed deals.",
    project,
  }),
  "pasalo a una tarea del proyecto: los reportes del CRM": () => ({
    title: "Fix the CRM reports",
    description: "Totals are off.",
    project,
  }),
  "recordame el lunes llamar a Ana": () => ({ title: "Call Ana", due_at: "2026-12-21" }),
  "creá una tarea para el informe semanal": () => ({ title: "Weekly report", description: "Sum the week." }),
  "revisá los permisos del CRM": () => ({ title: "Check the CRM permissions", description: "Who sees what.", project }),
};

/** The worker answers only once Home's turn that asked it has ended, so its result comes back as a turn of its own. */
let answer = () => {};
let answered = Promise.resolve();

const llm = scriptedLlm(async (req, { system, said, afterTool }) => {
  if (system.startsWith("You are Pricer")) {
    await answered;
    return say("The price is 1000.");
  }
  if (said.includes("<delegation_result"))
    return afterTool
      ? say(String(req.messages.at(-1)?.content))
      : callTool("follow", "task_create", { title: "Track the price", description: "Check it weekly." });
  if (afterTool) return say(String(req.messages.at(-1)?.content));
  if (said.includes("use a worker"))
    return callTool("w", "delegate", {
      worker: { name: "Pricer", instructions: "Find the price." },
      task: "Find the price",
      wait_s: 0,
    });
  if (said === "revisá el informe semanal")
    return callTool("u", "task_update", {
      task: env.core.store.tasks.list({ limit: 200 }).find((t) => t.title === "Weekly report")?.id,
      assignee: "superagent",
    });
  const args = reaches[said.trim()];
  return args ? callTool("t", "task_create", args()) : say("Ok.");
});

// A core per case: the owner's earlier messages in Home count as part of their request (DECISIONS.md#d-187).
let env: Awaited<ReturnType<typeof startCore>>;
let folder: TempDir;
beforeEach(async () => {
  answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  folder = tempDir("apx-home-tasks-");
  fs.writeFileSync(path.join(folder.path, "AGENTS.md"), "# Northwind CRM\n");
  env = await startCore({ llm });
  project = (await env.client.call("projects.register", { path: folder.path, init: true })).project.id;
});
afterEach(async () => {
  answer();
  await env.core.close();
  await env.cleanup();
  await folder.remove();
});

/** Sends the owner's words to a chat and returns its task tool's step in that turn. */
async function ask(text: string, thread = HOME_THREAD_ID) {
  const sent = await env.client.call("threads.send", { thread, text });
  await waitFor(() => Boolean(env.core.store.runs.get(sent.run.id)?.ended_at), `turn for "${text}"`);
  return env.core.store.runs.steps(sent.run.id).find((s) => s.tool.startsWith("task_"));
}
const task = (title: string) => env.core.store.tasks.list({ limit: 200 }).find((t) => t.title === title);
/** The cards in Home: the one that asks to start work apart, and the proposal card (which Home no longer shows). */
const homeCards = async () =>
  (await env.client.call("threads.get", { thread: HOME_THREAD_ID })).messages.flatMap((m) =>
    m.parts.filter((p) => p.type === "work_offer" || p.type === "task"),
  );

test("from Home, a task with no project the owner did not ask for is refused with what to do instead", async () => {
  const step = await ask("revisá la factura de Northwind");
  assert.match(step?.result ?? "", /^not created: from Home a task is for a project's work/);
  assert.match(step?.result ?? "", /start_session/);
  assert.equal(task("Check the Northwind invoice"), undefined);
});

test("from Home, the owner asking for a task in words creates it with no project", async () => {
  const step = await ask("creá una tarea para llamar al contador");
  assert.equal(step?.state, "ok");
  const t = task("Call the accountant");
  assert.ok(t, step?.result);
  assert.equal(t.project_id, undefined);
});

test("from Home, a project's task the owner did not ask apart is a proposal on its card, its own or unassigned", async () => {
  for (const [said, title, agent] of [
    ["revisá el pipeline del CRM", "Check the CRM pipeline", "superagent"],
    ["revisá los filtros del CRM", "Check the CRM filters", undefined],
  ] as const) {
    await ask(said);
    const t = task(title);
    assert.equal(t?.proposed, true, title);
    const cards = (await homeCards()).filter(
      (p) => (p.type === "work_offer" || p.type === "task") && p.task_id === t.id,
    );
    assert.deepEqual(
      cards,
      [
        {
          type: "work_offer",
          offer_id: cards[0]?.type === "work_offer" ? cards[0].offer_id : "",
          kind: "task",
          title,
          ...(agent ? { agent_id: agent } : {}),
          project_id: project,
          task_id: t.id,
          state: "offered",
        },
      ],
      `${title}: the card that asks to start it shows in Home, and no proposal card`,
    );
  }
  assert.equal(env.core.store.threads.context(HOME_THREAD_ID).task_handoff, undefined, "nothing was handed off");
});

test("from Home, the owner asking for a project's task creates it without a proposal", async () => {
  await ask("pasalo a una tarea del proyecto: los reportes del CRM");
  const t = task("Fix the CRM reports");
  assert.equal(t?.project_id, project);
  assert.equal(t?.proposed, undefined);
});

test("from Home, a dated reminder with nobody assigned is created", async () => {
  const step = await ask("recordame el lunes llamar a Ana");
  assert.equal(step?.state, "ok");
  assert.ok(task("Call Ana"), step?.result);
});

test("from Home, a turn hearing a result cannot open a task with no project the owner did not ask for", async () => {
  await ask("use a worker to find the dollar price");
  answer();
  const heard = await waitFor(
    () =>
      env.core.store.runs.list(HOME_THREAD_ID).find((r) => r.input?.origin.kind === "delegation_result" && r.ended_at),
    "Home hears the result",
  );
  const step = env.core.store.runs.steps(heard.id).find((s) => s.tool === "task_create");
  assert.match(step?.result ?? "", /^not created:/);
  assert.equal(task("Track the price"), undefined);
});

test("in a project's chat, tasks keep their way: an unassigned one the owner's words led to starts as a task", async () => {
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", project_id: project });
  await ask("revisá los permisos del CRM", chat.id);
  const t = task("Check the CRM permissions");
  assert.equal(t?.project_id, project);
  assert.equal(t?.proposed, undefined);
});

test("from Home, putting an agent on an agent's task with no project is the same door as creating one", async () => {
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await ask("creá una tarea para el informe semanal", chat.id);
  const step = await ask("revisá el informe semanal");
  assert.match(step?.result ?? "", /^not created: from Home a task is for a project's work/);
  assert.equal(task("Weekly report")?.assignee, undefined);
});
