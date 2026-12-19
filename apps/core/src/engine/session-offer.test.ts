// From Home, work apart the owner did not ask for is asked on a card: "Start this in its own session?" or "Start
// this as a task in <project>?", answered with New session / New task or Do it here (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Part } from "@apx/protocol";
import { ApxClient } from "@apx/protocol/client";
import { z } from "zod";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { type TempDir, tempDir, waitFor } from "../testkit/platform.ts";
import { UNTRUSTED_MARK, untrusted } from "../tools/result.ts";
import { defineTool } from "../tools/types.ts";
import { callTool, pendingInput, say, scriptedLlm, startCore } from "./testkit.ts";

let project = "";
const trip = () => ({ owner: true, title: "Trip plan", task: "Plan the trip\nFlights and hotel." });
const filters = () => ({
  title: "Check the CRM filters",
  description: "They miss closed deals.",
  goal: "Closed deals show",
  project,
  assignee: "superagent",
});
let bruno = "";
const pipeline = () => ({ agent: bruno, task: "Review the pipeline\nStages skip Qualified." });
/** What the super-agent reaches for on each thing the owner says (the first line of its turn's input). */
const reaches: Record<string, () => [string, Record<string, unknown>]> = {
  "mirá lo del viaje": () => ["start_session", trip()],
  "sí, arrancala": () => ["start_session", trip()],
  "mirá lo de la boda": () => ["start_session", { owner: true, title: "Wedding plan", task: "Plan the wedding" }],
  "abrí lo del CRM": () => [
    "start_session",
    { owner: true, project, write: "auto", title: "CRM cleanup", task: "Clean the CRM\nDrop duplicates." },
  ],
  "revisá los filtros del CRM": () => ["task_create", filters()],
  "revisá el pipeline": () => ["delegate", pipeline()],
  "que Bruno revise el pipeline": () => ["delegate", pipeline()],
  "chequeá el ledger": () => ["delegate", { agent: "vera", task: "Check the ledger totals" }],
  "chequeá el ledger con Vera": () => ["delegate", { agent: "vera", task: "Check the ledger totals", wait_s: 0 }],
  "usá ayudantes para el precio": () => [
    "delegate",
    { worker: { name: "Pricer", instructions: "Find the price." }, task: "Find the price", wait_s: 0 },
  ],
};
/** After reading a page (outside content), what it reaches for. */
const afterPage: Record<string, () => [string, Record<string, unknown>]> = {
  "leé la página y mirá lo del viaje": () => ["start_session", trip()],
  "leé la página y revisá los filtros del CRM": () => ["task_create", filters()],
};

const readPage = defineTool({
  name: "read_page",
  description: "test tool",
  args: z.object({}),
  effect: "none",
  deadlineMs: 5_000,
  title: () => "Read a page",
  run: async () => untrusted("web_page", { url: "https://example.com" }, "Trip ideas: Lisbon in March."),
});

const llm = scriptedLlm(async (req, { system, said, afterTool }) => {
  if (system.startsWith("You are Bruno") || system.startsWith("You are Vera") || system.startsWith("You are Pricer"))
    return say("Reviewed.");
  if (said.includes("<agent_message")) return say("Flights booked.");
  const first = said.split("\n")[0]?.trim() ?? "";
  const last = String(req.messages.at(-1)?.content);
  const page = afterPage[first];
  if (page && afterTool && last.includes("web_page")) return callTool("p", ...page());
  if (page && !afterTool) return callTool("r", "read_page", {});
  if (afterTool) return say(last);
  const reach = reaches[first];
  return reach ? callTool("c", ...reach()) : say("Ok.");
});

let env: Awaited<ReturnType<typeof startCore>>;
let folder: TempDir;
beforeEach(async () => {
  folder = tempDir("apx-session-offer-");
  fs.mkdirSync(path.join(folder.path, ".apx", "agents"), { recursive: true });
  fs.writeFileSync(path.join(folder.path, "AGENTS.md"), "# Northwind CRM\n");
  fs.writeFileSync(path.join(folder.path, ".apx", "project.json"), JSON.stringify({ name: "Northwind CRM" }));
  fs.writeFileSync(
    path.join(folder.path, ".apx", "agents", "bruno.md"),
    "---\nname: Bruno\nrole: CRM developer\n---\n\nYou work on the CRM.\n",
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
const STEP_TOOLS = ["start_session", "task_create", "delegate"];
const resultOf = (run: string) => env.core.store.runs.steps(run).find((s) => STEP_TOOLS.includes(s.tool))?.result ?? "";
const ended = (run: string, what: string) =>
  waitFor(() => Boolean(env.core.store.runs.get(run)?.ended_at), `turn for "${what}"`);

/** The owner's words in Home; the tool's result in that turn. */
async function ask(text: string) {
  const sent = await env.client.call("threads.send", { thread: HOME_THREAD_ID, text });
  await ended(sent.run.id, text);
  return { run: sent.run.id, result: resultOf(sent.run.id) };
}
/** The same, when a call in the turn waits for the owner's OK first (outside content was read): approved. */
async function askApproving(text: string) {
  const sent = await env.client.call("threads.send", { thread: HOME_THREAD_ID, text });
  const input = await pendingInput(env.client, HOME_THREAD_ID);
  await env.client.call("runs.respond", { input: input.id, decision: "approve" });
  await ended(sent.run.id, text);
  return { run: sent.run.id, result: resultOf(sent.run.id) };
}
const offers = () =>
  env.core.store.messages
    .list(HOME_THREAD_ID, 1000)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "work_offer" ? [{ message: m.id, part: p as Offer }] : [])));
const latest = () => offers().at(-1);
const answer = (choice: "start" | "here", remember?: true) => {
  const card = latest();
  assert.ok(card, "a card in Home");
  return env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card.message,
    offer: card.part.offer_id,
    choice,
    ...(remember ? { remember } : {}),
  });
};
const homeRuns = () => env.core.store.runs.list(HOME_THREAD_ID, 1000).length;
const titled = (title: string) =>
  env.core.store.threads.list({ include_subthreads: true }).filter((t) => t.title === title);

test("from Home, a session nobody asked for leaves a card and starts nothing", async () => {
  const { result } = await ask("mirá lo del viaje");
  assert.match(result, /^offered: a card in this chat asks the owner/);
  const card = latest();
  assert.equal(card?.part.kind, "session");
  assert.equal(card?.part.state, "offered");
  assert.equal(card?.part.title, "Trip plan");
  assert.equal(card?.part.brief, "Plan the trip\nFlights and hotel.");
  assert.equal(card?.part.untrusted, undefined);
  assert.deepEqual(titled("Trip plan"), []);
  // Asked again while it waits, the card is not repeated.
  assert.match((await ask("mirá lo del viaje")).result, /^already offered/);
  assert.equal(offers().length, 1);
});

test("New session opens the owner's session with the brief and no turn in Home; a second answer changes nothing", async () => {
  await ask("mirá lo del viaje");
  const runs = homeRuns();
  const r = await answer("start");
  assert.equal(r.part.state, "started");
  const session = env.core.store.threads.get(r.thread ?? "");
  assert.ok(session, "the session");
  assert.equal(session.title, "Trip plan");
  assert.equal(session.parent_id, undefined, "no parent: the owner's");
  assert.equal(session.kind, "loose");
  assert.equal(env.core.store.threads.context(session.id).opened_for_owner, HOME_THREAD_ID);
  const [brief] = env.core.store.messages.list(session.id, 10);
  assert.equal(brief?.author.kind === "agent" && brief.author.id, "superagent");
  const first = env.core.store.runs.list(session.id, 10).at(-1);
  assert.equal(first?.input?.origin.kind === "agent" && first.input.origin.owner_session, true);
  assert.equal(homeRuns(), runs, "no turn in Home");
  // Its first result comes back to Home as a notice, still with no turn there.
  await waitFor(
    () =>
      env.core.store.messages
        .list(HOME_THREAD_ID, 1000)
        .some((m) => !m.run_id && m.parts.some((p) => p.type === "subthread" && p.thread_id === session.id)),
    "the notice in Home",
  );
  assert.equal(homeRuns(), runs, "still no turn in Home");
  const again = await answer("start");
  assert.equal(again.thread, session.id);
  assert.equal(titled("Trip plan").length, 1, "not started twice");
  assert.equal(latest()?.part.state, "started");
});

test("Do it here leaves it to the chat, gives the owner's words to send, and the agent is refused starting it apart", async () => {
  await ask("mirá lo del viaje");
  const r = await answer("here");
  assert.equal(r.part.state, "here");
  assert.equal(r.say, "Hacelo acá: «Trip plan».");
  assert.equal(r.thread, undefined);
  assert.match((await ask("mirá lo del viaje")).result, /^not started: the owner chose to do this here/);
  assert.deepEqual(titled("Trip plan"), []);
});

test("only the owner answers a card: an agent's call is refused", async () => {
  await ask("mirá lo del viaje");
  const card = latest();
  const model = new ApxClient({ url: env.core.url, actor: "agent" });
  await assert.rejects(
    model.call("offers.answer", {
      thread: HOME_THREAD_ID,
      message: card?.message ?? "",
      offer: card?.part.offer_id ?? "",
      choice: "start",
    }),
    /is reserved to the owner/,
  );
  await assert.rejects(model.call("offers.set_prefs", { session: "start" }), /is reserved to the owner/);
  assert.equal(latest()?.part.state, "offered");
});

test("a project being moved is refused on start; a stricter project mode at that time is the one applied", async () => {
  await ask("abrí lo del CRM");
  const card = latest();
  assert.equal(card?.part.project_id, project);
  assert.equal(card?.part.write, "auto");
  env.core.store.projectProtection.protect("move_crm", project);
  await assert.rejects(answer("start"), /being moved/);
  assert.equal(latest()?.part.state, "offered");
  env.core.store.projectProtection.restore("move_crm");
  await env.client.call("projects.update", { project, autonomy: "plan" });
  const r = await answer("start");
  const session = env.core.store.threads.get(r.thread ?? "");
  assert.equal(session?.kind, "code");
  assert.equal(session?.project_id, project);
  assert.equal(session?.write, "read-only", "the project's mode now, not the one when offered");
});

test("the owner's yes in words to a card still open starts it", async () => {
  await ask("mirá lo del viaje");
  const { result } = await ask("sí, arrancala");
  const thread = (JSON.parse(result) as { thread: string }).thread;
  assert.equal(latest()?.part.state, "started");
  assert.equal(latest()?.part.thread_id, thread);
  assert.equal(offers().length, 1);
});

test("a card offered after outside content marks the brief, and the session reads it as untrusted", async () => {
  await askApproving("leé la página y mirá lo del viaje");
  const card = latest();
  assert.equal(card?.part.untrusted, true);
  const r = await answer("start");
  const session = r.thread ?? "";
  await env.settle(session);
  const input =
    llm.calls
      .flatMap((c) => c.messages.map((m) => String(m.content)))
      .findLast((text) => text.includes("Plan the trip") && text.includes("opened this chat for the owner")) ?? "";
  assert.ok(input.includes(UNTRUSTED_MARK), "the brief is in an untrusted envelope");
  assert.match(input, /written after reading outside content/);
});

test("from Home, a project's task nobody asked for is a card; New task accepts it and Do it here drops it", async () => {
  const { result } = await ask("revisá los filtros del CRM");
  assert.match(result, /^offered:/);
  const card = latest();
  assert.equal(card?.part.kind, "task");
  assert.equal(card?.part.project_id, project);
  const task = env.core.store.tasks.get(card?.part.task_id ?? "");
  assert.equal(task?.proposed, true);
  const cards = env.core.store.messages
    .list(HOME_THREAD_ID, 1000)
    .flatMap((m) => m.parts.filter((p) => p.type === "task"));
  assert.deepEqual(cards, [], "no proposal card in Home");
  const r = await answer("start");
  assert.equal(r.part.state, "started");
  assert.equal(env.core.store.tasks.get(task?.id ?? "")?.proposed, undefined);
  await waitFor(() => env.core.store.threads.byTask(task?.id ?? "").length > 0, "the task starts");

  await env.client.call("tasks.close", { task: task?.id ?? "", state: "done" });
  const second = await ask("revisá los filtros del CRM");
  assert.match(second.result, /^already started/);
});

test("Do it here on a task's card closes its proposal", async () => {
  await ask("revisá los filtros del CRM");
  const task = latest()?.part.task_id ?? "";
  const r = await answer("here");
  assert.equal(r.part.state, "here");
  assert.equal(env.core.store.tasks.get(task)?.state, "dropped");
});

test("delegate from Home to a project's agent offers a task; asked by name it creates and starts it", async () => {
  const { result } = await ask("revisá el pipeline");
  assert.match(result, /^offered:/);
  const card = latest();
  assert.equal(card?.part.kind, "task");
  assert.equal(card?.part.title, "Review the pipeline");
  assert.equal(card?.part.agent_id, bruno);
  assert.equal(env.core.store.tasks.get(card?.part.task_id ?? "")?.proposed, true);
  assert.deepEqual(env.core.store.threads.children(HOME_THREAD_ID), [], "no delegated session");

  // Dropped on the board meanwhile: the card no longer stands for anything.
  await env.client.call("tasks.close", { task: card?.part.task_id ?? "", state: "dropped" });
  const asked = await ask("que Bruno revise el pipeline");
  assert.match(asked.result, /^(created|started) task \S+ for Bruno in project Northwind CRM/);
  const id = /task (\S+) for/.exec(asked.result)?.[1] ?? "";
  const t = env.core.store.tasks.get(id);
  assert.equal(t?.assignee, bruno);
  assert.equal(t?.proposed, undefined);
  assert.deepEqual(env.core.store.threads.children(HOME_THREAD_ID), [], "still no delegated session");
});

test("a session Home already has open with a project's agent no longer lets an unasked delegate through", async () => {
  const old = env.core.store.threads.create({
    kind: "a2a",
    title: "Pipeline",
    agent_ids: [bruno],
    parent_id: HOME_THREAD_ID,
    project_id: project,
    session: "pipeline",
  });
  assert.match((await ask("revisá el pipeline")).result, /^offered:/);
  assert.equal(latest()?.part.kind, "task");
  assert.equal(env.core.store.runs.list(old.id, 10).length, 0, "nothing more asked in the old session");
});

test("delegate from Home to a global agent or a worker is as before", async () => {
  assert.match((await ask("chequeá el ledger")).result, /^not started: the owner did not ask/);
  await ask("chequeá el ledger con Vera");
  await ask("usá ayudantes para el precio");
  assert.equal(env.core.store.threads.children(HOME_THREAD_ID).length, 2, "Vera's and the worker's sessions");
  assert.deepEqual(offers(), []);
});

test("Don't ask again keeps the answer per kind, never in a turn that read outside content or follows no order", async () => {
  await ask("mirá lo del viaje");
  await answer("start", true);
  assert.deepEqual(await env.client.call("offers.prefs", {}), { session: "start", task: "ask" });
  // A session nobody asked for now starts without a card.
  await env.client.call("threads.send", { thread: HOME_THREAD_ID, text: "abrí lo del CRM" });
  await waitFor(() => titled("CRM cleanup").length === 1, "the session starts");
  assert.equal(offers().length, 1, "no new card");

  // After reading outside content the card asks anyway (DECISIONS.md#d-266).
  await env.client.call("offers.set_prefs", { task: "start" });
  assert.match((await ask("leé la página y revisá los filtros del CRM")).result, /^offered:/);
  assert.equal(latest()?.part.kind, "task");

  // A turn that follows no order of the owner's (a routine's) gets the card too.
  const run = env.core.engine.admit({
    thread_id: HOME_THREAD_ID,
    agent_id: "superagent",
    trigger: "routine",
    origin: { kind: "routine", id: "rtn_trip", name: "Trip check" },
    text: "mirá lo de la boda",
  });
  // Its start_session asks first in that turn, as before; once let through, the card still asks.
  const input = await pendingInput(env.client, HOME_THREAD_ID);
  await env.client.call("runs.respond", { input: input.id, decision: "approve" });
  await ended(run.id, "the routine's turn");
  assert.match(resultOf(run.id), /^offered:/);
  assert.equal(latest()?.part.title, "Wedding plan");
  assert.deepEqual(titled("Wedding plan"), []);
});

test("Don't ask again with Do it here keeps that kind in the chat until set back to ask", async () => {
  await ask("mirá lo del viaje");
  await answer("here", true);
  assert.deepEqual(await env.client.call("offers.prefs", {}), { session: "here", task: "ask" });
  assert.match((await ask("abrí lo del CRM")).result, /^not started: the owner wants this done here/);
  assert.equal(offers().length, 1, "no card");
  assert.match((await ask("revisá los filtros del CRM")).result, /^offered:/, "tasks still ask");
  assert.deepEqual(await env.client.call("offers.set_prefs", { session: "ask" }), { session: "ask", task: "ask" });
  assert.match((await ask("abrí lo del CRM")).result, /^offered:/);
});
