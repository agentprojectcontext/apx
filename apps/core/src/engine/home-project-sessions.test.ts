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
import { ownerSessionWrite } from "../tools/policy.ts";
import { untrusted } from "../tools/result.ts";
import { defineTool } from "../tools/types.ts";
import { callTool, inputOrEnd, pendingInput, say, scriptedLlm, startCore } from "./testkit.ts";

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
  "anotá en el CRM que el login hay que mirarlo": () => [
    "task_create",
    { title: "Look at the login", proposal_intent: "capture", project },
  ],
  "comprá toner para la oficina del CRM": () => [
    "task_create",
    { title: "Buy toner", kind: "errand", place: { categories: ["supermarket"] }, project },
  ],
  "revisá los filtros del CRM con la planilla": () => ["task_create", filters({ attachments: [attached] })],
  "sí, dale": () => ["task_create", filters()],
  "en paralelo, escribí las notas del CRM": () => [
    "task_create",
    { title: "Write the CRM notes", description: WRITE_NOTES, project },
  ],
  "usá un ayudante para las notas": () => [
    "delegate",
    { worker: { name: "Scribe", instructions: "Write what you are asked." }, task: WRITE_NOTES, wait_s: 0 },
  ],
  "usá un ayudante para mirar": () => [
    "delegate",
    {
      worker: { name: "Scribe", instructions: "Write what you are asked." },
      task: "Look around.",
      write: "auto",
      wait_s: 0,
    },
  ],
  "seguí con las notas": () => ["delegate", { session: "scribe", task: WRITE_NOTES, wait_s: 0 }],
};
/** What makes the agent write a file where it works. */
const WRITE_NOTES = "WRITE_NOTES: put notes.txt in the project.";
/** A file the owner shared in Home, by its media id. */
let attached = "";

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
  // In a session or chat of the project: change a file there.
  if (said.includes(WRITE_NOTES) && !said.startsWith("en paralelo"))
    return afterTool
      ? say("Written.")
      : callTool("w", "file_write", { path: "notes.txt", content: "Filters fixed.\n" });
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

test("a capture in a project is saved on the board, not a session", async () => {
  await ask("anotá en el CRM que el login hay que mirarlo");
  const capture = tasks().find((t) => t.title === "Look at the login");
  assert.ok(capture, "the capture is saved");
  assert.equal(capture.proposed, undefined, "saved on the board, no proposal to accept");
  assert.deepEqual(offers(), [], "no card");
});

test("an errand with a place in a project stays a task, not a session", async () => {
  await ask("comprá toner para la oficina del CRM");
  assert.ok(
    tasks().some((t) => t.title === "Buy toner"),
    "the errand is a task",
  );
  assert.equal(offers().filter((o) => o.part.kind === "session").length, 0, "no session card");
});

test("files given with a project's work reach its session's brief", async () => {
  const media = path.join(folder.path, "sheet.csv");
  fs.writeFileSync(media, "deal,stage\n");
  attached = media;
  await ask("revisá los filtros del CRM con la planilla");
  const card = offers().at(-1)?.part;
  assert.equal(card?.kind, "session");
  assert.match(card?.brief ?? "", /sheet\.csv/);
});

test("a yes in words to an old task card for the same work accepts that task, with no second card", async () => {
  // A task card left when this project's work was offered as a task.
  const t = await env.client.call("tasks.create", {
    ...filters(),
    assignee: "superagent",
    goal: "Closed deals show",
    propose: true,
  });
  env.core.store.messages.add({
    thread_id: HOME_THREAD_ID,
    author: { kind: "agent", id: "superagent" },
    parts: [
      {
        type: "work_offer",
        offer_id: "off_old",
        kind: "task",
        title: t.title,
        project_id: project,
        task_id: t.id,
        task_updated_at: t.updated_at,
        state: "offered",
      },
    ],
  });
  const { result } = await ask("sí, dale");
  assert.match(result, /^accepted /);
  assert.equal(env.core.store.tasks.get(t.id)?.proposed, undefined);
  assert.equal(offers().length, 1, "no second card");
  assert.equal(offers()[0]?.part.state, "started");
});

/** "Do it here" on a fresh project card; returns the words it sends. */
async function doItHereOnCard(): Promise<string> {
  await ask("revisá los filtros del CRM");
  const card = offers().at(-1);
  const r = await env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card?.message ?? "",
    offer: card?.part.offer_id ?? "",
    choice: "here",
  });
  return r.say ?? "";
}

test("a forgotten project note is left out of the Do it here turn", async () => {
  const note = env.core.store.memories.add({
    scope: "project",
    project_id: project,
    source: "owner",
    text: "Northwind CRM freezes deploys in December.",
  });
  env.core.store.memories.add({
    scope: "project",
    project_id: project,
    source: "owner",
    text: "Northwind CRM deploys only on Fridays.",
  });
  env.core.store.memories.forget(note.id);
  const words = await doItHereOnCard();
  await ask(words);
  assert.match(inputOf(words), /deploys only on Fridays/);
  assert.doesNotMatch(inputOf(words), /freezes deploys/);
});

test("a routine's turn in Home while a Do it here waits does not get the project", async () => {
  env.core.store.memories.add({
    scope: "project",
    project_id: project,
    source: "owner",
    text: "Northwind CRM deploys only on Fridays.",
  });
  const words = await doItHereOnCard();
  const run = env.core.engine.admit({
    thread_id: HOME_THREAD_ID,
    agent_id: "superagent",
    trigger: "routine",
    origin: { kind: "routine", id: "rtn_digest", name: "Morning digest" },
    text: "Morning digest",
  });
  await waitFor(() => Boolean(env.core.store.runs.get(run.id)?.ended_at), "the routine's turn");
  assert.equal(env.core.store.runs.get(run.id)?.input?.project_focus, undefined);
  assert.doesNotMatch(inputOf("Morning digest"), /deploys only on Fridays/);
  // The owner's own words still bring it.
  await ask(words);
  assert.match(inputOf(words), /deploys only on Fridays/);
});

test("a retried Do it here turn keeps the project", async () => {
  const words = await doItHereOnCard();
  const first = await ask(words);
  assert.equal(env.core.store.runs.get(first.run)?.input?.project_focus, project);
  const again = env.core.engine.admit({
    thread_id: HOME_THREAD_ID,
    agent_id: "superagent",
    trigger: "user",
    origin: { kind: "user" },
    text: words,
    retry_of: first.run,
  });
  await waitFor(() => Boolean(env.core.store.runs.get(again.id)?.ended_at), "the retried turn");
  assert.equal(env.core.store.runs.get(again.id)?.input?.project_focus, project);
});

/** The owner's session in the project that a Home request asked apart opens, with its first turn's file write. */
async function notesSession(): Promise<string> {
  const { result } = await ask("en paralelo, escribí las notas del CRM");
  return (JSON.parse(result) as { thread: string }).thread;
}
const notes = () => path.join(folder.path, "notes.txt");

test("in a Manual project, the owner's session an agent opened asks before changing files", async () => {
  await env.client.call("projects.update", { project, autonomy: "manual" });
  const session = await notesSession();
  const input = await pendingInput(env.client, session);
  assert.ok(input, "a card before the write");
  assert.equal(fs.existsSync(notes()), false, "nothing written before the owner's OK");
});

test("in an Auto project it writes; once the project is Manual, the same session asks", async () => {
  const session = await notesSession();
  assert.equal(await inputOrEnd(env.client, session), undefined, "no card");
  await waitFor(() => fs.existsSync(notes()), "the file is written");
  fs.rmSync(notes());
  // The project's write as it is now, not as it was when the session opened.
  await env.client.call("projects.update", { project, autonomy: "manual" });
  await env.client.call("threads.send", { thread: session, text: WRITE_NOTES });
  assert.ok(await pendingInput(env.client, session), "a card now");
  assert.equal(fs.existsSync(notes()), false);
});

test("a chat the owner opened in a Manual project keeps following its agent's mode", async () => {
  await env.client.call("projects.update", { project, autonomy: "manual" });
  const own = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", project_id: project });
  assert.equal(ownerSessionWrite(env.core.store, own), undefined, "not a session an agent opened");
  await env.client.call("threads.send", { thread: own.id, text: WRITE_NOTES });
  assert.equal(await inputOrEnd(env.client, own.id), undefined, "the agent's mode decides, no card");
  await waitFor(() => fs.existsSync(notes()), "the file is written");
  fs.rmSync(notes());
  const session = await notesSession();
  const opened = env.core.store.threads.get(session);
  assert.ok(opened);
  assert.equal(ownerSessionWrite(env.core.store, opened), "ask");
});

/** The session a helper of the owner's session works in, once `said` asked for it there. */
async function helperOf(session: string, said: string): Promise<string> {
  await env.client.call("threads.send", { thread: session, text: said });
  await waitFor(() => env.core.store.threads.children(session).length === 1, "the helper's session");
  return env.core.store.threads.children(session)[0] ?? "";
}

test("in a Manual project, a helper of a session an agent opened asks before changing files too", async () => {
  await env.client.call("projects.update", { project, autonomy: "manual" });
  const session = await sessionOf((await ask("en paralelo, revisá los filtros del CRM")).result);
  await env.settle(session.id);
  const helper = await helperOf(session.id, "usá un ayudante para las notas");
  assert.ok(await inputOrEnd(env.client, helper), "a card before the helper's write");
  assert.equal(fs.existsSync(notes()), false);
});

test("a helper opened while the project was in Auto asks once the project is Manual", async () => {
  const session = await sessionOf((await ask("en paralelo, revisá los filtros del CRM")).result);
  await env.settle(session.id);
  const helper = await helperOf(session.id, "usá un ayudante para mirar");
  await env.settle(helper);
  assert.equal(env.core.store.threads.get(helper)?.write, "auto", "opened as the project allowed then");
  await env.client.call("projects.update", { project, autonomy: "manual" });
  const runs = env.core.store.runs.list(helper).length;
  await env.client.call("threads.send", { thread: session.id, text: "seguí con las notas" });
  await waitFor(() => env.core.store.runs.list(helper).length > runs, "the helper goes on");
  assert.ok(await inputOrEnd(env.client, helper), "a card now");
  assert.equal(fs.existsSync(notes()), false);
});
