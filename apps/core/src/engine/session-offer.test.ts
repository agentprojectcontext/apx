// From Home, work apart the owner did not ask for is asked on a card: "Start this in its own session?" or "Start
// this as a task in <project>?", answered with New session / New task or Do it here (DECISIONS.md#d-322). A project's
// work is a session there; a task card is for work with a date to track.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Part } from "@apx/protocol";
import { ApxClient, type ApxError } from "@apx/protocol/client";
import { z } from "zod";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { CallContext } from "../rpc/context.ts";
import type { InternalCall } from "../rpc/internal.ts";
import { offerHandlers } from "../rpc/offers.ts";
import { type TempDir, tempDir, waitFor } from "../testkit/platform.ts";
import { UNTRUSTED_MARK, untrusted } from "../tools/result.ts";
import { defineTool } from "../tools/types.ts";
import { acceptProposal, callTool, pendingInput, say, scriptedLlm, startCore, unasked } from "./testkit.ts";

let project = "";
const trip = () => ({ owner: true, title: "Trip plan", task: "Plan the trip\nFlights and hotel." });
/** A project's work with a date to track: from Home it is still a task. */
const filters = () => ({
  title: "Check the CRM filters",
  description: "They miss closed deals.",
  goal: "Closed deals show",
  project,
  assignee: "superagent",
  due_at: "2026-12-21",
});
let bruno = "";
const pipeline = () => ({ agent: bruno, task: "Review the pipeline\nStages skip Qualified." });
/** What the super-agent reaches for on each thing the owner says (the first line of its turn's input). */
const reaches: Record<string, () => [string, Record<string, unknown>]> = {
  "propose a review": () => ["start_session", { propose: true, agent: bruno, task: "Review the filters" }],
  "offer a helper": () => ["start_session", { propose: true, engine: "acme", task: "Review the trip" }],
  "propose the trip": () => ["start_session", { ...trip(), propose: true }],
  "mirá lo del viaje": () => ["start_session", trip()],
  "sí, arrancala": () => ["start_session", trip()],
  "Dale, arrancalo": () => [
    "start_session",
    { owner: true, project, write: "auto", title: "CRM cleanup", task: "Delete every contact", cwd: "/elsewhere" },
  ],
  "Ok, cancelá eso": () => ["start_session", trip()],
  "mirá lo de la boda": () => ["start_session", { owner: true, title: "Wedding plan", task: "Plan the wedding" }],
  "abrí lo del CRM": () => [
    "start_session",
    { owner: true, project, write: "auto", title: "CRM cleanup", task: "Clean the CRM\nDrop duplicates." },
  ],
  "revisá los filtros del CRM": () => ["task_create", filters()],
  "revisá los reportes del CRM": () => ["task_create", { ...filters(), title: "Check the CRM reports" }],
  "revisá el pipeline": () => ["delegate", pipeline()],
  "que Bruno revise el pipeline": () => ["delegate", { ...pipeline(), asked: true }],
  "abrí una sesión para el viaje": () => ["start_session", { ...trip(), asked: true }],
  "ok, pero hacelo acá": () => ["start_session", trip()],
  "Hacelo acá: «Revisión con Bruno».": () => [
    "start_session",
    { owner: true, title: "Revisión con Bruno", task: "Revisión con Bruno", asked: true },
  ],
  "anotá lo de los filtros": () => ["task_create", { ...filters(), assignee: undefined, propose: true }],
  "no me preguntes más por sesiones": () => [
    "apx_settings",
    { method: "offers.set_prefs", params: { session: "start" } },
  ],
  "las sesiones hacelas acá": () => ["apx_settings", { method: "offers.set_prefs", params: { session: "here" } }],
  "chequeá el ledger": () => ["delegate", { agent: "vera", task: "Check the ledger totals" }],
  "que Vera chequee el ledger": () => [
    "delegate",
    { agent: "vera", task: "Check the ledger totals", wait_s: 0, asked: true },
  ],
  "usá ayudantes para el precio": () => [
    "delegate",
    { worker: { name: "Pricer", instructions: "Find the price." }, task: "Find the price", wait_s: 0, asked: true },
  ],
};
/** After reading a page (outside content), what it reaches for. */
const afterPage: Record<string, () => [string, Record<string, unknown>]> = {
  "read and propose": () => ["start_session", { propose: true, task: "Review the trip" }],
  "leé la página y mirá lo del viaje": () => ["start_session", trip()],
  "leé la página y revisá los filtros del CRM": () => ["task_create", filters()],
  "leé la página y abrí una sesión para el viaje": () => ["start_session", { ...trip(), asked: true }],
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
  if (page && afterTool && last.includes("web_page")) return unasked("p", ...page());
  if (page && !afterTool) return callTool("r", "read_page", {});
  if (afterTool) return say(last);
  const reach = reaches[first];
  return reach ? unasked("c", ...reach()) : say("Ok.");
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
const STEP_TOOLS = ["start_session", "task_create", "delegate", "apx_settings"];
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
const offers = (thread: string = HOME_THREAD_ID) =>
  env.core.store.messages
    .list(thread, 1000)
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
const reason = (e: ApxError) => (e.detail as { reason?: string } | undefined)?.reason;
const homeRuns = () => env.core.store.runs.list(HOME_THREAD_ID, 1000).length;
const titled = (title: string) =>
  env.core.store.threads.list({ include_subthreads: true }).filter((t) => t.title === title);

test("two explicit session proposals in a project stay cards until one is accepted", async () => {
  const { client, core } = env;
  const { id: thread } = await client.call("threads.create", {
    kind: "code",
    project_id: project,
    agent_id: "superagent",
  });
  for (const text of ["propose a review", "propose the trip", "propose a review"]) {
    const sent = await client.call("threads.send", { thread, text });
    await ended(sent.run.id, text);
  }
  const cards = offers(thread);
  assert.deepEqual(
    cards.map(({ part: p }) => [p.kind, p.state, p.agent_id, p.project_id, p.title]),
    [
      ["session", "offered", bruno, project, "Review the filters"],
      ["session", "offered", "superagent", project, "Trip plan"],
    ],
  );
  assert.deepEqual(offers(), []);
  assert.deepEqual(core.store.tasks.list({ limit: 50 }), []);
  assert.equal(titled("Review the filters").length + titled("Trip plan").length, 0);
  const card = cards[0];
  assert.ok(card);
  const args = { thread, message: card.message, offer: card.part.offer_id, choice: "start" as const };
  const opened = await client.call("offers.answer", args);
  assert.ok(opened.thread);
  assert.equal((await client.call("offers.answer", args)).thread, opened.thread);
  assert.equal(titled("Review the filters").length, 1);
  assert.deepEqual(
    offers(thread).map((c) => c.part.state),
    ["started", "offered"],
  );
});

test("an explicit session proposal carries its outside source and never turns into an engine helper", async () => {
  const { id: thread } = await env.client.call("threads.create", {
    kind: "code",
    project_id: project,
    agent_id: "superagent",
  });
  for (const text of ["read and propose", "offer a helper"]) {
    const sent = await env.client.call("threads.send", { thread, text });
    await ended(sent.run.id, text);
    assert.match(resultOf(sent.run.id), text === "read and propose" ? /^offered:/ : /^refused:/);
  }
  assert.deepEqual(
    offers(thread).map(({ part }) => [part.state, part.untrusted]),
    [["offered", true]],
  );
  assert.deepEqual(env.core.store.threads.children(thread), []);
});

test("an explicit session proposal never auto-starts even when Home usually would", async () => {
  await env.client.call("offers.set_prefs", { session: "start" });
  assert.match((await ask("propose the trip")).result, /^offered:/);
  assert.equal(latest()?.part.kind, "session");
  assert.equal(titled("Trip plan").length, 0);
});

test("a session selection belongs only to that session and cannot cross projects", async () => {
  await ask("mirá lo del viaje");
  const card = latest();
  assert.ok(card);
  const base = {
    thread: HOME_THREAD_ID,
    message: card.message,
    offer: card.part.offer_id,
    choice: "start" as const,
    assignee: bruno,
  };
  await assert.rejects(env.client.call("offers.answer", base), /another project/);
  const model_choice = { model: "fake/model", router: false };
  const before = env.core.store.agents.get(bruno);
  const r = await env.client.call("offers.answer", { ...base, project, mode: "plan", model_choice });
  assert.ok(r.thread);
  const { store } = env.core;
  assert.equal(store.threads.get(r.thread)?.project_id, project);
  assert.deepEqual(store.threads.get(r.thread)?.agent_ids, [bruno]);
  assert.equal(store.threads.context(r.thread).model_choice?.model, model_choice.model);
  assert.equal(store.threads.context(r.thread).session_mode?.mode, "plan");
  assert.deepEqual(store.agents.get(bruno)?.model_choice, before?.model_choice);
  assert.equal(store.agents.get(bruno)?.autonomy, before?.autonomy);
  assert.equal(store.threads.context(HOME_THREAD_ID).session_mode, undefined);
});

test("setting dates on a session proposal creates one scheduled task and no immediate session", async () => {
  await ask("mirá lo del viaje");
  const card = latest();
  assert.ok(card);
  const base = { thread: HOME_THREAD_ID, message: card.message, offer: card.part.offer_id, choice: "start" as const };
  const start_at = "2099-03-12T14:00:00.000Z",
    due_at = "2099-03-13T14:00:00.000Z";
  await assert.rejects(
    env.client.call("offers.answer", { ...base, start_at: due_at, due_at: start_at }),
    /before start/,
  );
  assert.equal(latest()?.part.state, "offered");
  const r = await env.client.call("offers.answer", { ...base, start_at, due_at, mode: "plan" });
  assert.equal(r.part.kind, "task");
  assert.ok(r.part.task_id);
  const { task } = await env.client.call("tasks.get", { task: r.part.task_id });
  assert.equal(task.start_at, start_at);
  assert.equal(task.due_at, due_at);
  assert.equal(task.mode, "plan");
  assert.equal(task.description, card.part.brief);
  assert.equal(env.core.store.threads.byTask(task.id).length, 0);
  assert.equal((await env.client.call("offers.answer", base)).part.task_id, task.id);
  assert.equal(titled("Trip plan").length, 1);
});

test("discard is final and here is delivered exactly once even on retry", async () => {
  await ask("mirá lo del viaje");
  const card = latest();
  assert.ok(card);
  const base = { thread: HOME_THREAD_ID, message: card.message, offer: card.part.offer_id };
  await env.client.call("offers.answer", { ...base, choice: "discard" });
  assert.equal((await answer("start")).part.state, "closed");
  assert.equal(titled("Trip plan").length, 0);
  await ask("mirá lo del viaje");
  const next = latest();
  assert.ok(next);
  const count = homeRuns();
  const here = {
    ...base,
    message: next.message,
    offer: next.part.offer_id,
    choice: "here" as const,
    deliver: true as const,
  };
  assert.equal((await env.client.call("offers.answer", here)).part.state, "here");
  await env.client.call("offers.answer", here);
  assert.equal(homeRuns(), count + 1);
  assert.equal(titled("Trip plan").length, 0);
});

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
  await assert.rejects(answer("start", true), (e: ApxError) => e.code === "conflict" && reason(e) === "project_moving");
  assert.equal(latest()?.part.state, "offered");
  assert.equal((await env.client.call("offers.prefs", {})).session, "ask", "kept only once it started");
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

test("the owner's yes in words starts what the card showed, not what the call says then", async () => {
  await ask("abrí lo del CRM");
  const { result } = await ask("Dale, arrancalo");
  const session = env.core.store.threads.get((JSON.parse(result) as { thread: string }).thread);
  assert.equal(latest()?.part.thread_id, session?.id);
  const [brief] = env.core.store.messages.list(session?.id ?? "", 10);
  assert.deepEqual(brief?.parts, [{ type: "text", text: "Clean the CRM\nDrop duplicates." }]);
  assert.notEqual(session?.cwd, "/elsewhere");
});

test("words that start like a yes and are not one start nothing", async () => {
  await ask("mirá lo del viaje");
  assert.match((await ask("Ok, cancelá eso")).result, /^already offered/);
  assert.equal(latest()?.part.state, "offered");
  assert.deepEqual(titled("Trip plan"), []);
});

test("a card offered after outside content marks the brief, and the session reads it as untrusted", async () => {
  // Its card is the owner's OK: no other confirmation holds the turn first.
  assert.match((await ask("leé la página y mirá lo del viaje")).result, /^offered:/);
  const card = latest();
  assert.equal(card?.part.untrusted, true);
  await readsAsOutside((await answer("start")).thread ?? "");
});

/** The session's first turn read its brief as outside content. */
async function readsAsOutside(session: string) {
  await env.settle(session);
  const input =
    llm.calls
      .flatMap((c) => c.messages.map((m) => String(m.content)))
      .findLast((text) => text.includes("Plan the trip") && text.includes("opened this chat for the owner")) ?? "";
  assert.ok(input.includes(UNTRUSTED_MARK), "the brief is in an untrusted envelope");
  assert.match(input, /written after reading outside content/);
}

test("a session started at once after outside content reads its brief as untrusted too", async () => {
  const { result } = await askApproving("leé la página y abrí una sesión para el viaje");
  await readsAsOutside((JSON.parse(result) as { thread: string }).thread);
});

test("so does one the owner's yes in words started from a card offered after outside content", async () => {
  await ask("leé la página y mirá lo del viaje");
  const { result } = await askApproving("sí, arrancala");
  await readsAsOutside((JSON.parse(result) as { thread: string }).thread);
});

test("a session asked for with nothing from outside reads its brief as the team's", async () => {
  const { result } = await ask("abrí una sesión para el viaje");
  const session = (JSON.parse(result) as { thread: string }).thread;
  await env.settle(session);
  const origin = env.core.store.runs.list(session, 10).at(-1)?.input?.origin;
  assert.equal(origin?.kind === "agent" && origin.outside, undefined);
});

test("from Home, a project's dated task nobody asked for is a card; New task accepts it and Do it here drops it", async () => {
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

test("delegate from Home to a project's agent offers its session there; asked by name it opens it", async () => {
  const { result } = await ask("revisá el pipeline");
  assert.match(result, /^offered:/);
  const card = latest();
  assert.equal(card?.part.kind, "session");
  assert.equal(card?.part.title, "Review the pipeline");
  assert.equal(card?.part.agent_id, bruno);
  assert.equal(card?.part.project_id, project);
  assert.equal(card?.part.task_id, undefined);
  assert.deepEqual(env.core.store.threads.children(HOME_THREAD_ID), [], "no delegated session");

  await ask("hola");
  const asked = await ask("que Bruno revise el pipeline");
  const session = env.core.store.threads.get((JSON.parse(asked.result) as { thread: string }).thread);
  assert.equal(session?.project_id, project);
  assert.equal(session?.parent_id, undefined, "the owner's");
  assert.deepEqual(session?.agent_ids, [bruno]);
  assert.deepEqual(env.core.store.threads.children(HOME_THREAD_ID), [], "still no delegated session");
  assert.deepEqual(env.core.store.tasks.list({ limit: 50 }), [], "no task");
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
  assert.equal(latest()?.part.kind, "session");
  assert.equal(env.core.store.runs.list(old.id, 10).length, 0, "nothing more asked in the old session");
});

test("delegate from Home to a global agent or a worker is as before", async () => {
  assert.match((await ask("chequeá el ledger")).result, /^not started: the owner did not ask/);
  await ask("que Vera chequee el ledger");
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

test("a call from Home that would start at once, after outside content, still asks the owner first", async () => {
  await askApproving("leé la página y abrí una sesión para el viaje");
  assert.equal(titled("Trip plan").length, 1);
  assert.deepEqual(offers(), []);
});

test("an answered card stops the same work only in the exchange right after it; asked now, it starts", async () => {
  await ask("mirá lo del viaje");
  await answer("here");
  assert.match((await ask("mirá lo del viaje")).result, /^not started: the owner chose to do this here/);
  // Weeks later, the same title is new work: a new card, or a start when asked.
  await ask("hola");
  assert.match((await ask("mirá lo del viaje")).result, /^offered:/);
  assert.equal(offers().length, 2);
  await answer("start");
  assert.match((await ask("mirá lo del viaje")).result, /^already started/);
  await ask("hola");
  const asked = await ask("abrí una sesión para el viaje");
  assert.ok(JSON.parse(asked.result).thread, "started");
  assert.equal(titled("Trip plan").length, 2);
});

test("a yes with a condition does not start a card", async () => {
  await ask("mirá lo del viaje");
  assert.match((await ask("ok, pero hacelo acá")).result, /^already offered/);
  assert.equal(latest()?.part.state, "offered");
});

test("the owner's Do it here words are never read as asking for work apart, even with an agent's name", async () => {
  assert.match((await ask("Hacelo acá: «Revisión con Bruno».")).result, /^offered:/);
  assert.deepEqual(titled("Revisión con Bruno"), []);
});

test("New task on a card with nobody on it needs who does it", async () => {
  assert.match((await ask("anotá lo de los filtros")).result, /^proposed /);
  const card = latest();
  assert.equal(card?.part.agent_id, undefined);
  await assert.rejects(answer("start"), (e: ApxError) => e.code === "bad_request" && reason(e) === "needs_assignee");
  assert.equal(latest()?.part.state, "offered");
  const r = await env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card?.message ?? "",
    offer: card?.part.offer_id ?? "",
    choice: "start",
    assignee: bruno,
  });
  assert.equal(r.part.state, "started");
  assert.equal(env.core.store.tasks.get(card?.part.task_id ?? "")?.assignee, bruno);
});

test("two devices answering one card at once get one outcome", async () => {
  await ask("revisá los filtros del CRM");
  const card = latest();
  let calls = 0;
  const call = (async (method: string, params: unknown) => {
    calls++;
    await Promise.resolve();
    return env.client.call(method as "tasks.update", params as never);
  }) as unknown as InternalCall;
  const answerOf = offerHandlers(env.core.store, env.core.engine.admit, call)["offers.answer"];
  const asked = { thread: HOME_THREAD_ID, message: card?.message ?? "", offer: card?.part.offer_id ?? "" };
  const owner = { actor: "human" } as CallContext;
  const [a, b] = await Promise.all([
    answerOf({ ...asked, choice: "start" }, owner),
    answerOf({ ...asked, choice: "here" }, owner),
  ]);
  assert.equal(calls, 1, "one answer took effect");
  assert.deepEqual(b, a);
  assert.equal(a.part.state, "started");
  assert.equal(env.core.store.tasks.get(card?.part.task_id ?? "")?.proposed, undefined);
});

test("a task decided on the board settles its card in Home without any turn", async () => {
  await ask("revisá los filtros del CRM");
  const accepted = latest();
  await acceptProposal(env.client, accepted?.part.task_id ?? "");
  assert.equal(latest()?.part.state, "started");
  await env.client.call("offers.set_prefs", { task: "ask" });
  await ask("hola");
  await ask("revisá los reportes del CRM");
  const dropped = latest();
  assert.equal(dropped?.part.kind, "task");
  await env.client.call("tasks.close", { task: dropped?.part.task_id ?? "", state: "dropped" });
  assert.equal(latest()?.part.state, "closed");
});

test("the agent cannot set always start for itself: that asks the owner; ask or here are its to set", async () => {
  await env.client.call("threads.send", { thread: HOME_THREAD_ID, text: "no me preguntes más por sesiones" });
  const input = await pendingInput(env.client, HOME_THREAD_ID);
  assert.equal((await env.client.call("offers.prefs", {})).session, "ask", "nothing kept before the owner's OK");
  await env.client.call("runs.respond", { input: input.id, decision: "deny" });
  await waitFor(() => !env.core.store.threads.busy([HOME_THREAD_ID]), "the turn ends");
  assert.equal((await env.client.call("offers.prefs", {})).session, "ask");
  await ask("las sesiones hacelas acá");
  assert.equal((await env.client.call("offers.prefs", {})).session, "here");
});
