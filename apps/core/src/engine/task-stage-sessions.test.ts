// Each stage of a task is worked in a short chat of its own: it leaves a note and the next one starts clean with the
// owner's words, the goal, the stages and those notes (DECISIONS.md#d-334).
import assert from "node:assert/strict";
import os from "node:os";
import { after, before, test } from "node:test";
import { proposalFrom } from "../domain/proposal-source.ts";
import type { Origin } from "../domain/runs.ts";
import { primaryTaskSession } from "../domain/task-session.ts";
import { waitFor } from "../testkit/platform.ts";
import { scratchName } from "../tools/folders.ts";
import { untrusted } from "../tools/result.ts";
import { wakeAfterConnect } from "./connect-wake.ts";
import { continueTask } from "./task-continue.ts";
import { promotedBrief } from "./task-handoff.ts";
import { MAX_STAGE_CHATS, stageBrief } from "./task-next-stage.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const taskOf = (s: string) => /(task_\w+)/.exec(s)?.[1] ?? "";
const inputs: Array<{ said: string; all: string }> = [];
const llm = scriptedLlm(async (req, { system, said, afterTool }) => {
  if (!system.startsWith("You are Vera")) return say("ok");
  const all = JSON.stringify(req.messages);
  const task = taskOf(/Task (task_\w+)/.exec(all)?.[0] ?? all);
  const tools = req.messages.filter((m) => m.role === "tool").length;
  if (!afterTool) inputs.push({ said, all });
  // The next stage's chat: it finishes the task.
  if (said.includes("next stage of your task"))
    return afterTool ? say("Done.") : callTool("end", "task_close", { task, state: "done", note: "sheets read back" });
  if (all.includes("Keeps on working")) {
    if (said.includes("Part 2 of at most"))
      return afterTool ? say("Done.") : callTool("k3", "task_close", { task, state: "done", note: "both read back" });
    if (tools === 0) return callTool("k1", "plan", { steps: "- [x] Check the photos\n- [~] Write the sheets" });
    if (tools === 1) return callTool("k2", "file_write", { path: "half.csv", content: "half of the sheets" });
    return say("Half of the sheets are written.");
  }
  if (tools === 0)
    return callTool("w", "file_write", { path: "photos.csv", content: "14 blurry photos SECRET-DETAIL" });
  if (tools === 1)
    return callTool("u", "task_update", {
      task,
      stages: [
        { title: "Check the photos", state: "done", note: "14 blurry of 82" },
        { title: "Write the sheets", state: "pending" },
      ],
    });
  return say("The list of blurry photos is in photos.csv; use the other 68.");
});

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const create = (title: string) =>
  env.client.call("tasks.create", { title, description: `${title}: photos and sheets.`, assignee: "vera" });
const closed = (id: string) => waitFor(() => env.core.store.tasks.get(id)?.state === "done", "closed");
const sessionsOf = (id: string) => env.core.store.threads.byTask(id);

test("a finished stage ends its chat, and the next one starts in a clean chat with what it left", async () => {
  const task = await create("Renew the catalog");
  await closed(task.id);
  const [first, second, ...more] = sessionsOf(task.id);
  assert.ok(first && second && !more.length, "one chat per stage");
  assert.deepEqual([first.title, second.title], ["Check the photos", "Write the sheets"]);
  assert.equal(primaryTaskSession(env.core.store, env.core.store.tasks.get(task.id) as typeof task)?.id, second.id);
  assert.equal(first.unread, 0, "a stage that ended while the task goes on is no news for the owner");
  const start = inputs.find((i) => i.said.includes("next stage of your task") && i.all.includes(task.id));
  assert.ok(start);
  assert.match(start.all, /Renew the catalog: photos and sheets\./, "the owner's words");
  assert.match(start.all, /- \[~\] Write the sheets/, "the stage it opens for is under way");
  assert.match(start.all, /14 blurry of 82/, "the stage's note");
  assert.match(start.all, /use the other 68/, "what the last chat said at the end");
  assert.ok(start.all.includes(first.id), "where to read the rest");
  assert.doesNotMatch(start.all, /SECRET-DETAIL/, "none of the earlier chat's work comes along");
});

test("the next stage's chat keeps the folder, the model and what the owner let it do in this task", async () => {
  const { store } = env.core;
  const task = store.tasks.create({
    title: "Move on",
    description: "Two stages.",
    status: "doing",
    assignee: "vera",
    thread_id: store.threads.create({ kind: "task", title: "Move on", agent_ids: ["vera"] }).id,
    by: "owner",
  });
  const old = store.threads.create({
    kind: "loose",
    title: "Move on",
    agent_ids: ["vera"],
    task_id: task.id,
    cwd: os.tmpdir(),
    write: "auto",
  });
  store.threads.mergeContext(old.id, { by_stage: true, model_choice: { model: "fake/other", router: false } });
  store.approvals.grant({ key: "tool:shell" } as never, "session", old.id, "vera");
  const admitted: Admitted[] = [];
  const run = finished(old.id);
  store.taskStages.change(
    task.id,
    [
      { title: "One", state: "done" },
      { title: "Two", state: "pending" },
    ],
    {},
    { by: "vera" },
  );
  store.threads.mergeContext(task.thread_id, { progress_at: new Date().toISOString() });
  continueTask(store, recorder(admitted, run), run);
  const next = store.threads.get(admitted[0]?.thread_id ?? "");
  assert.ok(next && next.id !== old.id);
  assert.equal(next.cwd, os.tmpdir());
  assert.equal(next.write, "auto");
  assert.deepEqual(store.threads.context(next.id).model_choice, { model: "fake/other", router: false });
  assert.ok(store.approvals.allows({ key: "tool:shell" } as never, next.id, "vera"));

  // A late turn of the chat it left starts nothing: the task goes on in the new one.
  admitted.length = 0;
  continueTask(store, recorder(admitted, run), finished(old.id));
  assert.equal(admitted.length, 0);
});

/** Stands for the engine's admit: keeps what was asked of it. */
const recorder = (into: Admitted[], run: unknown) =>
  ((r: Admitted) => {
    into.push(r);
    return run;
  }) as never;

/** A task of vera's worked in one chat, with its first stage just done; `ctx` is that chat's. */
function atStageEnd(title: string, ctx: object, note?: string) {
  const { store } = env.core;
  const task = store.tasks.create({
    title,
    description: "The photos, then the sheets.",
    status: "doing",
    assignee: "vera",
    thread_id: store.threads.create({ kind: "task", title, agent_ids: ["vera"] }).id,
    by: "owner",
  });
  const chat = store.threads.create({ kind: "loose", title, agent_ids: ["vera"], task_id: task.id });
  store.threads.mergeContext(chat.id, ctx);
  const run = finished(chat.id);
  const stages = [
    { title: "One", state: "done" as const, ...(note ? { note } : {}) },
    { title: "Two", state: "pending" as const },
  ];
  store.taskStages.change(task.id, stages, {}, { by: "vera" });
  // A stage ends after its chat began: never in the same millisecond, however fast the machine.
  store.threads.mergeContext(task.thread_id, { progress_at: new Date(Date.now() + 5).toISOString() });
  const admitted: Admitted[] = [];
  const goOn = () => continueTask(store, recorder(admitted, run), run);
  return { task, chat, run, admitted, goOn };
}
type Admitted = { thread_id: string; origin: Origin; text: string };
/** The turn APX asked for, as it runs. */
const started = (a: Admitted) =>
  env.core.store.runs.create({
    thread_id: a.thread_id,
    agent_id: "vera",
    trigger: "system",
    input: { text: a.text, origin: a.origin },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });

test("work that began in one long chat ends in it", () => {
  const { chat, admitted, goOn } = atStageEnd("Old way", {});
  goOn();
  assert.deepEqual(
    admitted.map((a) => a.thread_id),
    [chat.id],
  );
});

test("a chat something comes back to later keeps the task", () => {
  const { store } = env.core;
  const { chat, admitted, goOn } = atStageEnd("Wakes up", { by_stage: true });
  const now = Date.now();
  store.continuations.create(
    {
      thread_id: chat.id,
      agent_id: "vera",
      purpose: "look at the build",
      condition: { kind: "time", at: new Date(now + 3_600_000).toISOString() },
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + 7_200_000).toISOString(),
    },
    "test",
  );
  goOn();
  assert.deepEqual(
    admitted.map((a) => a.thread_id),
    [chat.id],
  );
});

test("what the next stage starts with stays under a page, however long the notes were", () => {
  const { store } = env.core;
  const { chat, admitted, goOn } = atStageEnd("Long notes", { by_stage: true }, "note ".repeat(100));
  goOn();
  const next = store.threads.get(admitted[0]?.thread_id ?? "");
  assert.ok(next && next.id !== chat.id);
  const brief = stageBrief(store, next) ?? "";
  assert.match(brief, /trust="untrusted"/, "agents' notes are data");
  assert.ok(brief.length < 3_000, `${brief.length} characters`);
});

test("outside content one stage read still marks what the next one proposes", () => {
  const { store } = env.core;
  const { run, admitted, goOn } = atStageEnd("Read the web", { by_stage: true });
  store.runs.beginStep(run.id, { call_id: "web", tool: "web_fetch", args: {}, effect: "none" });
  store.runs.endStep(run.id, "web", "ok", untrusted("web_page", {}, "Some numbers."));
  assert.equal(proposalFrom(store, run.id), "web");
  goOn();
  const next = started(admitted[0] as Admitted);
  assert.notEqual(next.thread_id, run.thread_id);
  assert.equal(proposalFrom(store, next.id), "web");
});

test("going on in Chats from a later stage still says what the owner asked", () => {
  const { store } = env.core;
  const { task, admitted, goOn } = atStageEnd("Take it to Chats", { by_stage: true });
  goOn();
  const next = started(admitted[0] as Admitted);
  store.runs.setState(next, "completed");
  const chat = store.threads.create({ kind: "agent", title: "Mine", agent_ids: ["vera"] });
  store.threads.mergeContext(chat.id, { promoted_from: next.thread_id, from_task: task.id });
  assert.match(promotedBrief(store, chat) ?? "", /The photos, then the sheets\./);
});

test("work on the shared computer stays in the chat that has it", () => {
  const { chat, admitted, goOn } = atStageEnd("On the computer", { by_stage: true });
  env.core.store.settings.write("computer_chats", [chat.id]);
  try {
    goOn();
  } finally {
    env.core.store.settings.write("computer_chats", []);
  }
  assert.deepEqual(
    admitted.map((a) => a.thread_id),
    [chat.id],
  );
});

const question = (chat: string, run: string, prompt: string) => {
  const input = env.core.store.inputs.create({
    thread_id: chat,
    agent_id: "vera",
    run_id: run,
    kind: "question",
    prompt,
    nonblocking: true,
    external: false,
    waitMs: 3_600_000,
    call_id: prompt,
  } as never);
  return input as { id: string };
};

test("an optional question still open keeps its chat: the answer comes back to it", () => {
  const { chat, run, admitted, goOn } = atStageEnd("Asks on the side", { by_stage: true });
  question(chat.id, run.id, "Red or blue?");
  goOn();
  assert.deepEqual(
    admitted.map((a) => a.thread_id),
    [chat.id],
  );
});

test("what the owner answered in any stage reaches the ones after it", () => {
  const { store } = env.core;
  const { chat, run, admitted, goOn } = atStageEnd("Knows the answers", { by_stage: true });
  store.inputs.settle(question(chat.id, run.id, "Which brand?").id, "answered", "Acme, never on Sundays");
  goOn();
  const next = store.threads.get((admitted[0] as Admitted).thread_id);
  assert.ok(next && next.id !== chat.id);
  assert.match(stageBrief(store, next) ?? "", /Which brand\?.*Acme, never on Sundays/);
});

test("a connection the owner makes later wakes the chat at work, not the one left behind", () => {
  const { store } = env.core;
  const { chat, admitted, goOn } = atStageEnd("Offers an app", { by_stage: true });
  store.messages.add({
    thread_id: chat.id,
    author: { kind: "agent", id: "vera" },
    parts: [{ type: "connect", offers: [{ kind: "integration", id: "acme-mail", label: "Acme mail" }] }],
  } as never);
  goOn();
  const next = admitted[0]?.thread_id;
  assert.notEqual(next, chat.id);
  admitted.length = 0;
  wakeAfterConnect(store, recorder(admitted, undefined), { what: "integration", id: "acme-mail" });
  assert.deepEqual(
    admitted.map((a) => a.thread_id),
    [next],
  );
});

test("a stage whose first turn only reads goes on, as any first turn does", () => {
  const { store } = env.core;
  const { task, admitted, goOn } = atStageEnd("Reads first", { by_stage: true });
  goOn();
  // The stage before ended before this chat began.
  store.threads.mergeContext(task.thread_id, { progress_at: new Date(Date.now() - 1000).toISOString() });
  const next = started(admitted[0] as Admitted);
  store.runs.beginStep(next.id, { call_id: "r", tool: "file_read", args: { path: "a.csv" }, effect: "none" });
  store.runs.endStep(next.id, "r", "ok", "rows");
  admitted.length = 0;
  continueTask(store, recorder(admitted, next), store.runs.setState(next, "completed"));
  assert.deepEqual(
    admitted.map((a) => a.thread_id),
    [next.thread_id],
  );
});

test("an agent that keeps adding stages stops at a limit and the task waits for the owner", () => {
  const { store } = env.core;
  const { task, admitted, goOn } = atStageEnd("Never ends", { by_stage: true });
  goOn();
  let opened = 1;
  for (let i = 0; i < MAX_STAGE_CHATS + 5 && admitted.length; i++) {
    const run = store.runs.setState(started(admitted[0] as Admitted), "completed");
    const doing = store.taskStages.list(task.id).find((s) => s.state === "doing");
    assert.ok(doing);
    const more = [
      { id: doing.id, state: "done" as const },
      { title: `Polish ${i}`, state: "pending" as const },
    ];
    store.taskStages.change(task.id, more, {}, { by: "vera" });
    store.threads.mergeContext(task.thread_id, { progress_at: new Date(Date.now() + 5).toISOString() });
    admitted.length = 0;
    continueTask(store, recorder(admitted, run), run);
    opened += admitted.length;
  }
  assert.equal(opened, MAX_STAGE_CHATS);
  assert.equal(store.tasks.get(task.id)?.awaits_owner, true);
});

test("a later stage finds the files the one before left in its temp folder", () => {
  const { store } = env.core;
  const { chat, admitted, goOn } = atStageEnd("Keeps its temp files", { by_stage: true });
  goOn();
  const next = store.threads.get((admitted[0] as Admitted).thread_id);
  assert.ok(next && next.id !== chat.id);
  assert.equal(scratchName(store, next), scratchName(store, chat));
});

test("a chat that did several long stages keeps a one-line title, and both say they are stages", () => {
  const { store } = env.core;
  const { task, chat, admitted, goOn } = atStageEnd("Long titles", { by_stage: true });
  store.taskStages.change(
    task.id,
    ["A", "B"].map((x) => ({ title: x.repeat(80), state: "done" as const })),
    {},
    { by: "vera" },
  );
  goOn();
  const left = store.threads.get(chat.id);
  assert.ok(left && left.title.length <= 120 && !left.title.includes("\n"), left?.title);
  assert.equal(left.stage, true);
  assert.equal(store.threads.get((admitted[0] as Admitted).thread_id)?.stage, true);
});

test("the brief is still there when another turn was queued before the first one began", () => {
  const { store } = env.core;
  const { admitted, goOn } = atStageEnd("Queued words", { by_stage: true }, "a note");
  goOn();
  const first = started(admitted[0] as Admitted);
  started(admitted[0] as Admitted);
  const next = store.threads.get(first.thread_id) as { id: string; task_id: string };
  assert.match(stageBrief(store, next) ?? "", /a note/);
  store.runs.setState(first, "completed");
  assert.equal(stageBrief(store, next), undefined, "told once");
});

/** A turn of vera's that ended in this chat. */
function finished(thread: string) {
  const { store } = env.core;
  const run = store.runs.create({
    thread_id: thread,
    agent_id: "vera",
    trigger: "system",
    input: { text: "", origin: { kind: "user" } },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  return store.runs.setState(run, "completed");
}

test("a turn that went on working past the stage keeps its chat", async () => {
  const task = await create("Keeps on working");
  await closed(task.id);
  assert.equal(sessionsOf(task.id).length, 1);
});
