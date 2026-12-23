// Each stage of a task is worked in a short chat of its own: it leaves a note and the next one starts clean with the
// owner's words, the goal, the stages and those notes (DECISIONS.md#d-334).
import assert from "node:assert/strict";
import os from "node:os";
import { after, before, test } from "node:test";
import { primaryTaskSession } from "../domain/task-session.ts";
import { waitFor } from "../testkit/platform.ts";
import { continueTask } from "./task-continue.ts";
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
  if (tools === 0) return callTool("w", "file_write", { path: "photos.csv", content: "14 blurry photos SECRET-DETAIL" });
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
  assert.equal(second.title, "Write the sheets");
  assert.equal(primaryTaskSession(env.core.store, env.core.store.tasks.get(task.id) as typeof task)?.id, second.id);
  const start = inputs.find((i) => i.said.includes("next stage of your task") && i.all.includes(task.id));
  assert.ok(start);
  assert.match(start.all, /Renew the catalog: photos and sheets\./, "the owner's words");
  assert.match(start.all, /14 blurry of 82/, "the stage's note");
  assert.match(start.all, /use the other 68/, "what the last chat said at the end");
  assert.ok(start.all.includes(first.id), "where to read the rest");
  if (process.env.SHOW) console.log(start.all.replaceAll("\\n","\n").slice(-5200));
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
  const admitted: Array<{ thread_id: string }> = [];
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
  continueTask(store, ((r: { thread_id: string }) => (admitted.push(r), run)) as never, run);
  const next = store.threads.get(admitted[0]?.thread_id ?? "");
  assert.ok(next && next.id !== old.id);
  assert.equal(next.cwd, os.tmpdir());
  assert.equal(next.write, "auto");
  assert.deepEqual(store.threads.context(next.id).model_choice, { model: "fake/other", router: false });
  assert.ok(store.approvals.allows({ key: "tool:shell" } as never, next.id, "vera"));

  // A late turn of the chat it left starts nothing: the task goes on in the new one.
  admitted.length = 0;
  continueTask(store, ((r: { thread_id: string }) => (admitted.push(r), run)) as never, finished(old.id));
  assert.equal(admitted.length, 0);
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
