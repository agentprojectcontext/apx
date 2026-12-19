// From Home a project's work opens the owner's session in that project, asked on a card when they did not ask apart; a
// task stays for what they ask as one or what has a date to track. "Do it here" on a project's card brings that
// project's notes and skills into the one turn it starts (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Part } from "@apx/protocol";
import { z } from "zod";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { type TempDir, tempDir, waitFor } from "../testkit/platform.ts";
import { untrusted } from "../tools/result.ts";
import { defineTool } from "../tools/types.ts";
import { callTool, pendingInput, say, scriptedLlm, startCore } from "./testkit.ts";

let project = "";
let bruno = "";
const filters = (extra: Record<string, unknown> = {}) => ({
  title: "Check the CRM filters",
  description: "They miss closed deals.",
  project,
  ...extra,
});
/** What the super-agent reaches for on each thing the owner says (the first line of its turn's input). */
const reaches: Record<string, () => [string, Record<string, unknown>]> = {
  "revisá los filtros del CRM": () => ["task_create", filters()],
  "en paralelo, revisá los filtros del CRM": () => ["task_create", filters()],
  "revisá el pipeline": () => ["delegate", { agent: bruno, task: "Review the pipeline\nStages skip Qualified." }],
  "que Bruno revise el pipeline": () => [
    "delegate",
    { agent: bruno, task: "Review the pipeline\nStages skip Qualified.", wait_s: 0 },
  ],
  "recordame el lunes revisar los filtros del CRM": () => ["task_create", filters({ due_at: "2026-12-21" })],
  "creá una tarea para los filtros del CRM": () => ["task_create", filters()],
};

const readPage = defineTool({
  name: "read_page",
  description: "test tool",
  args: z.object({}),
  effect: "none",
  deadlineMs: 5_000,
  title: () => "Read a page",
  run: async () => untrusted("web_page", { url: "https://example.com" }, "Filters: add a closed-deals view."),
});
/** After reading a page (outside content), what it reaches for. */
const AFTER_PAGE = "leé la página y, en paralelo, revisá los filtros del CRM";

const llm = scriptedLlm(async (req, { system, said, afterTool }) => {
  if (system.startsWith("You are Bruno")) return say("Reviewed.");
  const first = said.split("\n")[0]?.trim() ?? "";
  const last = String(req.messages.at(-1)?.content);
  if (first === AFTER_PAGE && afterTool && last.includes("web_page")) return callTool("p", "task_create", filters());
  if (first === AFTER_PAGE && !afterTool) return callTool("r", "read_page", {});
  if (afterTool) return say(last);
  const reach = reaches[first];
  return reach ? callTool("c", ...reach()) : say("Ok.");
});

let env: Awaited<ReturnType<typeof startCore>>;
let folder: TempDir;
beforeEach(async () => {
  folder = tempDir("apx-home-project-sessions-");
  fs.mkdirSync(path.join(folder.path, ".apx", "agents"), { recursive: true });
  fs.writeFileSync(path.join(folder.path, "AGENTS.md"), "# Northwind CRM\n");
  fs.writeFileSync(path.join(folder.path, ".apx", "project.json"), JSON.stringify({ name: "Northwind CRM" }));
  fs.writeFileSync(
    path.join(folder.path, ".apx", "agents", "bruno.md"),
    "---\nname: Bruno\nrole: CRM developer\n---\n\nYou work on the CRM.\n",
  );
  const skill = path.join(folder.path, ".apx", "skills", "crm-release");
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(
    path.join(skill, "SKILL.md"),
    "---\nname: crm-release\ndescription: Ships a CRM release.\n---\nTag, build, deploy.\n",
  );
  env = await startCore({ llm, extraTools: [readPage] });
  project = (await env.client.call("projects.register", { path: folder.path })).project.id;
  bruno = (await env.client.call("agents.list", {})).agents.find((a) => a.name === "Bruno")?.id ?? "";
});
afterEach(async () => {
  await env.core.close();
  await env.cleanup();
  await folder.remove();
});

type Offer = Extract<Part, { type: "work_offer" }>;
const STEP_TOOLS = ["task_create", "delegate"];
const resultOf = (run: string) => env.core.store.runs.steps(run).find((s) => STEP_TOOLS.includes(s.tool))?.result ?? "";

/** The owner's words in Home; the tool's result in that turn. */
async function ask(text: string) {
  const sent = await env.client.call("threads.send", { thread: HOME_THREAD_ID, text });
  await waitFor(() => Boolean(env.core.store.runs.get(sent.run.id)?.ended_at), `turn for "${text}"`);
  return { run: sent.run.id, result: resultOf(sent.run.id) };
}
const offers = () =>
  env.core.store.messages
    .list(HOME_THREAD_ID, 1000)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "work_offer" ? [{ message: m.id, part: p as Offer }] : [])));
const tasks = () => env.core.store.tasks.list({ limit: 200 }).filter((t) => t.project_id === project);
/** What the model read as the input of the turn that answered these words. */
const inputOf = (text: string) =>
  String(
    llm.calls
      .map((c) => c.messages.at(-1)?.content)
      .findLast((content) => String(content).includes(text) && !String(content).includes("tool_result")) ?? "",
  );

/** The owner's session a result names: its thread as the owner sees it. */
async function sessionOf(result: string) {
  const id = (JSON.parse(result) as { thread: string }).thread;
  return (await env.client.call("threads.get", { thread: id })).thread;
}

test("from Home, a project's work nobody asked apart is a session card for that project, and no task", async () => {
  const { result } = await ask("revisá los filtros del CRM");
  assert.match(result, /^offered: a card in this chat asks the owner/);
  const card = offers().at(-1)?.part;
  assert.equal(card?.kind, "session");
  assert.equal(card?.project_id, project);
  assert.equal(card?.title, "Check the CRM filters");
  assert.match(card?.brief ?? "", /They miss closed deals/);
  assert.equal(card?.task_id, undefined);
  assert.deepEqual(tasks(), [], "no task, proposed or not");

  // Its New session opens the owner's session in the project.
  const card2 = offers().at(-1);
  const r = await env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card2?.message ?? "",
    offer: card2?.part.offer_id ?? "",
    choice: "start",
  });
  const { thread } = await env.client.call("threads.get", { thread: r.thread ?? "" });
  assert.equal(thread.kind, "code");
  assert.equal(thread.project_id, project);
  assert.equal(thread.parent_id, undefined);
  assert.equal(thread.owner_writes, true);
});

test("from Home, a project's work asked apart opens the owner's session in the project at once", async () => {
  await env.client.call("projects.update", { project, autonomy: "plan" });
  const { result } = await ask("en paralelo, revisá los filtros del CRM");
  const session = await sessionOf(result);
  assert.equal(session.kind, "code");
  assert.equal(session.project_id, project, "the project's folder");
  assert.equal(session.parent_id, undefined, "no parent: the owner's");
  assert.equal(session.owner_writes, true);
  assert.equal(session.write, "read-only", "the project's write ceiling");
  assert.equal(JSON.parse(result).owner, true);
  assert.deepEqual(offers(), []);
  assert.deepEqual(tasks(), []);
});

test("delegate from Home to a project's agent is a session card unasked, and the agent's own session asked by name", async () => {
  assert.match((await ask("revisá el pipeline")).result, /^offered:/);
  const card = offers().at(-1)?.part;
  assert.equal(card?.kind, "session");
  assert.equal(card?.agent_id, bruno);
  assert.equal(card?.project_id, project);
  assert.deepEqual(tasks(), []);

  await ask("hola");
  const asked = await ask("que Bruno revise el pipeline");
  const session = await sessionOf(asked.result);
  assert.equal(session.project_id, project);
  assert.equal(session.parent_id, undefined);
  assert.deepEqual(session.agent_ids, [bruno]);
  assert.deepEqual(env.core.store.threads.children(HOME_THREAD_ID), [], "no delegated session");
  assert.deepEqual(tasks(), []);
});

test("from Home, a project's work with a date to track is still a task", async () => {
  await ask("recordame el lunes revisar los filtros del CRM");
  const [t] = tasks();
  assert.ok(t, "a task");
  assert.equal(t.due_at?.slice(0, 10), "2026-12-21");
  assert.equal(offers().filter((o) => o.part.kind === "session").length, 0, "no session card");
});

test("from Home, the owner asking for a task makes a task in the project", async () => {
  await ask("creá una tarea para los filtros del CRM");
  const [t] = tasks();
  assert.ok(t, "a task");
  assert.equal(t.proposed, undefined);
  assert.deepEqual(offers(), []);
});

test("Do it here on a project's card gives that one turn the project's notes and skills, never another agent's", async () => {
  env.core.store.memories.add({
    scope: "project",
    project_id: project,
    source: "owner",
    text: "Northwind CRM deploys only on Fridays.",
  });
  env.core.store.memories.add({
    scope: "agent",
    agent_id: bruno,
    project_id: project,
    source: "agent",
    text: "Bruno keeps the staging password rotation private.",
  });
  await ask("revisá los filtros del CRM");
  assert.doesNotMatch(inputOf("revisá los filtros del CRM"), /deploys only on Fridays|crm-release/);
  const card = offers().at(-1);
  const r = await env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card?.message ?? "",
    offer: card?.part.offer_id ?? "",
    choice: "here",
  });
  assert.ok(r.say);
  await ask(r.say);
  const focused = inputOf(r.say);
  assert.match(focused, /Northwind CRM deploys only on Fridays/);
  assert.match(focused, /crm-release/);
  assert.doesNotMatch(focused, /staging password/, "never another agent's notes");

  await ask("¿y qué más hay?");
  const next = inputOf("¿y qué más hay?");
  assert.ok(next, "the next turn's input");
  assert.doesNotMatch(next, /deploys only on Fridays|crm-release/, "only that one turn");
});

test("a Home turn the owner did not start with Do it here gets no project context", async () => {
  env.core.store.memories.add({
    scope: "project",
    project_id: project,
    source: "owner",
    text: "Northwind CRM deploys only on Fridays.",
  });
  await ask("revisá los filtros del CRM");
  const card = offers().at(-1);
  const r = await env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card?.message ?? "",
    offer: card?.part.offer_id ?? "",
    choice: "here",
  });
  // Something else first: the card's answer no longer stands for that turn, nor for a later one.
  await ask("otra cosa");
  assert.doesNotMatch(inputOf("otra cosa"), /deploys only on Fridays/);
  await ask(r.say ?? "");
  assert.doesNotMatch(inputOf(r.say ?? ""), /deploys only on Fridays/);
});

test("a project's work asked apart after reading outside content still asks the owner before its session starts", async () => {
  const sent = await env.client.call("threads.send", { thread: HOME_THREAD_ID, text: AFTER_PAGE });
  const input = await pendingInput(env.client, HOME_THREAD_ID);
  const titled = () =>
    env.core.store.threads.list({ include_subthreads: true }).filter((t) => t.title === "Check the CRM filters");
  assert.deepEqual(titled(), [], "nothing started before the owner's OK");
  await env.client.call("runs.respond", { input: input.id, decision: "approve" });
  await waitFor(() => Boolean(env.core.store.runs.get(sent.run.id)?.ended_at), "the turn ends");
  const [session] = titled();
  assert.equal(session?.project_id, project);
  assert.equal(session?.parent_id, undefined);
});
