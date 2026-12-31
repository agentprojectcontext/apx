// Putting an agent on a task whose work has not begun starts it, so task_update asks as task_create does: a note saved
// first and assigned after is not a way around the owner's card (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { type TempDir, tempDir, waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const TITLE = "Rework the CRM filters";
let project = "";
let bruno = "";
let late: Record<string, unknown> | undefined;
/** Saves the work as a note, then puts Bruno on it; or creates it at once with `late`. */
const llm = scriptedLlm((req, { system, said }) => {
  if (system.startsWith("You are Bruno")) return say("Reviewed.");
  const last = req.messages.at(-1);
  const result = last?.role === "tool" ? String(last.content) : "";
  const work = { title: TITLE, description: "Rewrite them all.", goal: "Filters rewritten", project };
  const asked = said.includes("que Bruno");
  if (late) return result ? say("Ok.") : callTool("late", "task_create", { ...work, assignee: bruno, asked, ...late });
  if (!result) return callTool("note", "task_create", { ...work, proposal_intent: "capture" });
  if (/^created /.test(result)) return callTool("put", "task_update", { task: made()?.id, assignee: bruno, asked });
  return say("Ok.");
});

let env: Awaited<ReturnType<typeof startCore>>;
let folder: TempDir;
beforeEach(async () => {
  late = undefined;
  folder = tempDir("apx-task-update-");
  fs.mkdirSync(path.join(folder.path, ".apx", "agents"), { recursive: true });
  fs.writeFileSync(path.join(folder.path, "AGENTS.md"), "# Northwind CRM\n");
  fs.writeFileSync(path.join(folder.path, ".apx", "project.json"), JSON.stringify({ name: "Northwind CRM" }));
  fs.writeFileSync(
    path.join(folder.path, ".apx", "agents", "bruno.md"),
    "---\nname: Bruno\nrole: CRM developer\n---\n\nYou work on the CRM.\n",
  );
  env = await startCore({ llm });
  project = (await env.client.call("projects.register", { path: folder.path })).project.id;
  bruno = (await env.client.call("agents.list", {})).agents.find((a) => a.name === "Bruno")?.id ?? "";
});
afterEach(async () => {
  await env.core.close();
  await env.cleanup();
  await folder.remove();
});

const made = () => env.core.store.tasks.list({ limit: 200 }).find((t) => t.title === TITLE);
const sessions = () => env.core.store.threads.byTask(made()?.id ?? "").length;
async function ask(text: string, thread = HOME_THREAD_ID) {
  const sent = await env.client.call("threads.send", { thread, text });
  await waitFor(() => Boolean(env.core.store.runs.get(sent.run.id)?.ended_at), `turn for "${text}"`);
}
const cards = (thread: string) =>
  env.core.store.messages
    .list(thread, 200)
    .flatMap((m) =>
      m.parts.flatMap((part) => (part.type === "work_offer" || part.type === "task" ? [{ message: m.id, part }] : [])),
    );

test("from Home, a note then an agent on it is asked on a card, and its button starts it", async () => {
  await ask("¿qué opinás de los filtros del CRM?");
  assert.equal(made()?.assignee, bruno);
  assert.equal(made()?.proposed, true);
  assert.equal(sessions(), 0, "nothing started");
  const [card] = cards(HOME_THREAD_ID);
  assert.ok(card?.part.type === "work_offer");
  await env.client.call("offers.answer", {
    thread: HOME_THREAD_ID,
    message: card.message,
    offer: card.part.offer_id,
    choice: "start",
  });
  assert.equal(made()?.proposed, undefined);
  await waitFor(() => sessions() === 1, "its work starts");
});

test("from Home, the owner naming who does it starts it with no card", async () => {
  await ask("que Bruno rehaga los filtros del CRM");
  assert.equal(made()?.proposed, undefined);
  assert.deepEqual(cards(HOME_THREAD_ID), []);
  await waitFor(() => sessions() === 1, "its work starts");
});

test("outside Home the same two steps leave a proposal", async () => {
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await ask("¿qué opinás de los filtros del CRM?", chat.id);
  assert.equal(made()?.proposed, true);
  assert.equal(sessions(), 0);
  assert.deepEqual(
    cards(chat.id).map((c) => c.part.type),
    ["task"],
  );
});

test("a start already past is no later start: the task is asked like any other", async () => {
  late = { start_at: "2020-01-01T09:00:00.000Z" };
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await ask("¿qué opinás de los filtros del CRM?", chat.id);
  assert.equal(made()?.proposed, true);
  assert.equal(sessions(), 0);
});
