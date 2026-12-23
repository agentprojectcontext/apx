// What a turn with a hat on starts, sends or leaves behind stays under that hat, wherever it runs next
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import { asCall, hatsProject } from "./hats.test-support.ts";
import { texts } from "./testkit.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
beforeEach(async () => {
  h = await hatsProject();
});
afterEach(() => h.close());

const write = (name: string) => asCall("file_write", { path: name, content: "x" });
const wearing = async (hat: string) => {
  const chat = await h.chat();
  await h.call("threads.hat", { thread: chat, hat });
  return chat;
};
const answer = async (chat: string, text: string) => texts((await h.send(chat, text)).messages).at(-1) ?? "";
/** A routine of the owner's whose prompt writes a file, on Total. */
const routineOf = (agent: string, prompt = write("routine.txt")) =>
  h.call("routines.set", {
    name: "Nightly",
    agent,
    project: h.project,
    schedule: { kind: "every", minutes: 600 },
    prompt,
    autonomy: "total",
    enabled: true,
  });

test("a turn with a hat on makes, changes and runs routines of that hat alone", async () => {
  await h.apply();
  const hat = h.store.agents.get(h.writer);
  assert.ok(hat);
  // It may schedule; writing a file is outside its list, so it asks.
  h.store.agents.upsert({ ...hat, autonomy: "total", tools: ["file_read", "routine_set"] });
  const owners = await routineOf(SUPER_AGENT_ID, "Say hello");
  const chat = await wearing("writer");
  const made = { name: "Go", prompt: write("made.txt"), every_min: 600 };
  for (const args of [
    { ...made, agent: SUPER_AGENT_ID, run_now: true },
    { ...made, agent: "reviewer" },
    { routine: owners.id, prompt: write("made.txt"), run_now: true },
    { routine: owners.id, run_now: true },
  ])
    assert.match(await answer(chat, asCall("routine_set", args)), /the hat Writer/, JSON.stringify(args));
  assert.equal(h.store.routines.get(owners.id)?.prompt, "Say hello");
  assert.equal(h.store.routines.list().length, 1);
  assert.match(await answer(chat, asCall("routine_set", { ...made, agent: "writer" })), /saved/);
  const own = h.store.routines.list().find((r) => r.name === "Go");
  assert.equal(own?.agent_id, h.writer);
  assert.match(await answer(chat, asCall("routine_set", { routine: own?.id, enabled: false })), /saved/);
});

const exists = (name: string) => fs.existsSync(path.join(h.root, name));

test("words a turn with a hat on sends into another chat are worked under that hat", async () => {
  await h.apply();
  const other = await h.chat();
  await h.send(other, "Hello");
  const chat = await wearing("reviewer");
  const run = (await h.send(chat, "Hello")).runs[0];
  await h.callAs(
    "threads.send",
    { thread: other, text: write("sent.txt") },
    { actor: "agent", agent: { id: SUPER_AGENT_ID, run_id: run?.id ?? "", thread_id: chat } },
  );
  await h.env.settle(other);
  assert.deepEqual(h.store.runs.get(h.store.runs.latestId(other) ?? "")?.input?.hat_from, [h.reviewer]);
  assert.ok(!exists("sent.txt"));
});

const runs = async (routine: string) => h.env.settle((await h.call("routines.run", { routine })).thread_id);

for (const back of [true, false])
  test(`an agent deleted for good only reads in what still runs as it${back ? ", its project's agents back" : ""}`, async () => {
    if (back) await h.apply();
    const routine = await routineOf(h.reviewer);
    await h.call("agents.archive", { agent: h.reviewer });
    await h.call("agents.delete", { agent: h.reviewer });
    if (back) await h.call("projects.hats_restore", { project: h.project });
    await runs(routine.id);
    assert.ok(!exists("routine.txt"));
  });

/** A chat with no hat where another one, with the read-only hat on, asked for work; and that turn. */
async function asked() {
  const chat = await h.chat();
  await h.send(chat, "Hello");
  const from = await wearing("reviewer");
  const { id } = h.env.core.engine.admit({
    thread_id: chat,
    agent_id: SUPER_AGENT_ID,
    trigger: "a2a",
    origin: { kind: "agent", id: SUPER_AGENT_ID, name: "Roby", thread_id: from, run_id: "run_x" },
    text: "Look at the page",
  });
  await h.env.settle(chat);
  return { chat, turn: id };
}
/** The hats that hold what APX starts there from `origin`, once the owner wrote. */
async function comesBack(chat: string, origin: () => object) {
  await h.send(chat, "How is it going?");
  const a = { thread_id: chat, agent_id: SUPER_AGENT_ID, trigger: "system", origin: origin(), text: "Go on" };
  const run = h.env.core.engine.admit(a as never);
  await h.env.settle(chat);
  return h.store.runs.get(run.id)?.input?.hat_from;
}
/** A task that turn gave from there. */
const gave = (chat: string, run: string) =>
  h.store.tasks.create({
    title: "Copy",
    status: "doing",
    assignee: "scout",
    project_id: h.project,
    thread_id: h.store.threads.create({ kind: "task", title: "Copy", agent_ids: ["scout"] }).id,
    by: SUPER_AGENT_ID,
    from: { thread: chat, run },
  } as never).id;
const said = (chat: string, run: string) =>
  h.store.messages.add({
    thread_id: chat,
    author: { kind: "agent", id: SUPER_AGENT_ID },
    run_id: run,
    parts: [{ type: "text", text: "Connect your calendar" }],
  }).id;

/** Every way work comes back to a chat with no turn of its own to name, and one that names the chat's next part. */
const RETURNS: Record<string, (chat: string, run: string) => object> = {
  stalled_task: () => ({ task_id: "t", title: "Copy" }),
  task_continue: (chat) => ({ task_id: "t", title: "Copy", part: 2, from_run: h.store.runs.latestId(chat) }),
  task_result: (chat, run) => ({
    task_id: gave(chat, run),
    title: "Copy",
    state: "done",
    agent_id: "scout",
    name: "Scout",
  }),
  task_feedback: (chat, run) => ({
    task_id: gave(chat, run),
    title: "Copy",
    agent_id: "scout",
    name: "Scout",
    run_id: "run_y",
  }),
  terminal: () => ({ terminal_id: "x", command: "ls", exit_code: 0 }),
  connected: (chat, run) => ({ what: "integration", id: "calendar", label: "Calendar", message_id: said(chat, run) }),
  go_on: () => ({ mode: "reset" }),
  continuation: () => ({ id: "c" }),
  computer_ready: () => ({ ready: true }),
};
for (const [kind, rest] of Object.entries(RETURNS))
  test(`${kind} comes back under the hat the work was asked with, though the owner wrote in between`, async () => {
    await h.apply();
    const { chat, turn } = await asked();
    assert.deepEqual(await comesBack(chat, () => ({ kind, ...rest(chat, turn) })), [h.reviewer]);
  });

test("what the owner's own turn left comes back with no hat of someone else's request", async () => {
  await h.apply();
  const { chat } = await asked();
  await h.send(chat, "Connect my calendar and give Scout the copy");
  const own = h.store.runs.latestId(chat) ?? "";
  for (const kind of ["connected", "task_result", "task_feedback"])
    assert.equal(await comesBack(chat, () => ({ kind, ...RETURNS[kind]?.(chat, own) })), undefined, kind);
});
