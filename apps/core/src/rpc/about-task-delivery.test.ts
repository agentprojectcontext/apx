// What reaches a task answered from Home (threads.send about_task): the message picked for it, once, and nothing else.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { bindTaskInput } from "../domain/task-input-wait.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

/** What Home's agent does in its turns about a task: hands the words over, `times` times, after `first` settles. */
let home:
  | { task: string; times?: number; first?: () => Promise<unknown>; between?: () => Promise<unknown> }
  | undefined;
let step = 0;
const results: string[] = [];
const llm = scriptedLlm(async (req, { said, afterTool }) => {
  const users = req.messages.filter((m) => m.role === "user").map((m) => String(m.content));
  if (home && users.at(-1)?.includes("[about a task]") && !afterTool) step = 0;
  if (home && users.some((c) => c.includes("[about a task]"))) {
    if (step > 0) results.push(String(req.messages.findLast((m) => m.role === "tool")?.content ?? ""));
    if (step === 0) await home.first?.();
    else if (step < (home.times ?? 1)) await home.between?.();
    if (step++ < (home.times ?? 1))
      return callTool(`u${step}`, "task_update", { task: home.task, awaits_owner: false });
    return say("done");
  }
  if (afterTool) return say("done");
  if (
    said.includes("Question test") &&
    !req.messages.some((m) => /Their answer|owner answered/.test(String(m.content)))
  )
    return callTool("q1", "ask_owner", { question: "Which cover?" });
  return say("noted");
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});
beforeEach(() => {
  home = undefined;
  step = 0;
  results.length = 0;
});

async function asking() {
  const task = await env.client.call("tasks.create", {
    title: "Question test",
    description: "Renew the Acme catalog.",
    assignee: "superagent",
    status: "doing",
  });
  const { store } = env.core;
  const pending = () => store.threads.byTask(task.id).flatMap((t) => store.inputs.pending(t.id));
  await waitFor(() => pending().length > 0, "the task's question");
  const [input] = pending();
  assert.ok(input);
  return { id: task.id, input, pending, answer: () => store.inputs.get(input.id)?.answer };
}
const send = (text: string, more: Record<string, unknown> = {}) =>
  env.client.call("threads.send", { thread: HOME_THREAD_ID, text, ...more });
const asked = async (task: string) =>
  ((await env.client.call("tasks.get", { task })).task.asked ?? []).map((a) => a.text);
/** Every time a model call of the task's own chat got these words. */
const heardIn = (chat: string, words: string) =>
  env.core.store.runs.list(chat, 50).filter((r) => r.input?.text.includes(words)).length;
/** Holds Home's first call until `open` is called. */
function gate() {
  let open = () => {};
  let reached = false;
  const held = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return {
    first: () => {
      reached = true;
      return held;
    },
    reached: () => waitFor(() => reached, "Home's turn at work"),
    open: () => open(),
  };
}

test("the answer reaches the task once, in the turn that asked", async () => {
  const t = await asking();
  home = { task: t.id };
  await send("the workshop one", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  await env.settle(t.input.thread_id);
  assert.equal(t.answer(), "the workshop one");
  const again = env.core.store.runs.list(t.input.thread_id, 50).filter((r) => r.input?.origin.kind === "input_answer");
  assert.deepEqual(again, [], "no second turn repeats it");
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, false);
});

test("a hold of the owner's beside the question stays, and nothing is passed", async () => {
  const t = await asking();
  await env.client.call("tasks.update", { task: t.id, awaits_owner: true, why: "Not until I check the budget" });
  const { waiting } = await env.client.call("tasks.get", { task: t.id });
  assert.deepEqual(
    waiting.map(({ kind, text }) => [kind, text]),
    [
      ["question", "Which cover?"],
      ["hold", "Not until I check the budget"],
    ],
  );
  home = { task: t.id };
  await send("blue", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  assert.equal(t.pending().length, 1);
  assert.equal(env.core.store.tasks.get(t.id)?.awaits_owner, true);
  assert.match(results.at(-1) ?? "", /only the owner answers this/);
});

test("what the owner writes into the turn about something else never goes with the answer", async () => {
  const t = await asking();
  const g = gate();
  home = { task: t.id, first: g.first };
  await send("the workshop one", { about_task: t.id });
  await g.reached();
  await send("also, move my private appointment to Friday", { mode: "steer" });
  g.open();
  await env.settle(HOME_THREAD_ID);
  assert.equal(t.answer(), "the workshop one");
  assert.deepEqual(await asked(t.id), ["the workshop one"]);
});

test("what they wrote in Home just before is not kept on the task", async () => {
  const t = await asking();
  await send("my appointment is private");
  await env.settle(HOME_THREAD_ID);
  home = { task: t.id };
  await send("the workshop one", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  assert.deepEqual(await asked(t.id), ["the workshop one"]);
});

test("sent now, a message about another task keeps its own turn and does not cut the one at work", async () => {
  const a = await asking();
  const b = await asking();
  const g = gate();
  home = { task: a.id, first: g.first };
  await send("answer for A", { about_task: a.id });
  await g.reached();
  const { message } = await send("answer for B", { about_task: b.id, mode: "queue" });
  assert.deepEqual(await env.client.call("runs.send_now", { message: message.id }), { now: false });
  g.open();
  await waitFor(() => a.answer() !== undefined, "A's answer");
  await env.settle(HOME_THREAD_ID);
  assert.equal(a.answer(), "answer for A");
  assert.deepEqual(await asked(a.id), ["answer for A"]);
  await waitFor(async () => (await asked(b.id)).length > 0, "B's words");
  assert.deepEqual(await asked(b.id), ["answer for B"]);
});

test("words written before the question was asked do not answer it", async () => {
  const t = await asking();
  const { store } = env.core;
  const { run_id, thread_id, agent_id } = t.input;
  let next = "";
  home = {
    task: t.id,
    first: async () => {
      const ask = { run_id, thread_id, agent_id, call_id: "q2", kind: "question" as const, waitMs: 60_000 };
      await waitFor(
        () => Date.now() > Date.parse(store.messages.list(HOME_THREAD_ID, 1)[0]?.created_at ?? ""),
        "a tick",
      );
      const q2 = store.inputs.create({ ...ask, prompt: "Shall I pay the invoice?" });
      bindTaskInput(store, q2);
      next = q2.id;
      await env.client.call("runs.respond", { input: t.input.id, text: "answered on the card" });
    },
  };
  await send("yes, that one", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  assert.equal(t.answer(), "answered on the card");
  assert.equal(store.inputs.get(next)?.answer, undefined);
  assert.match(results.at(-1) ?? "", /began to wait for this after they wrote/);
});

test("a hold set again in the same turn is not answered by the same words", async () => {
  const task = await env.client.call("tasks.create", { title: "Book", description: "Book it", assignee: "vera" });
  const chat = env.core.store.threads.byTask(task.id)[0]?.id ?? "";
  await env.settle(chat);
  await env.client.call("tasks.update", { task: task.id, awaits_owner: true, why: "Which day is the fair?" });
  home = {
    task: task.id,
    times: 2,
    between: async () => {
      await env.settle(chat);
      await env.client.call("tasks.update", { task: task.id, awaits_owner: true, why: "Shall I pay now?" });
    },
  };
  await send("yes, Friday", { about_task: task.id });
  await env.settle(HOME_THREAD_ID);
  await env.settle(chat);
  assert.equal(heardIn(chat, "yes, Friday"), 1);
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, true);
});

for (const [name, change] of [
  ["in review", { status: "review" as const }],
  ["to start later", { start_at: "2099-01-01T10:00:00Z" }],
] as const)
  test(`a task ${name} keeps the words and does not go on`, async () => {
    const t = await asking();
    await env.client.call("tasks.update", { task: t.id, ...change });
    const before = env.core.store.runs.list(t.input.thread_id, 50).length;
    home = { task: t.id };
    await send("blue", { about_task: t.id });
    await env.settle(HOME_THREAD_ID);
    assert.equal(t.answer(), undefined);
    assert.equal(env.core.store.runs.list(t.input.thread_id, 50).length, before);
    assert.deepEqual(await asked(t.id), ["blue"]);
    assert.match(results.at(-1) ?? "", /not to go on now/);
  });

test("a message edited or taken back in line leaves only what the agent took", async () => {
  const t = await asking();
  const g = gate();
  home = { task: t.id, first: g.first };
  await send("first", { about_task: t.id });
  await g.reached();
  const edited = await send("typo wrods", { about_task: t.id, mode: "queue" });
  await env.client.call("runs.update_queued", { run: edited.run.id, text: "fixed words" });
  const removed = await send("something I took back", { about_task: t.id, mode: "queue" });
  await env.client.call("runs.remove_queued", { run: removed.run.id });
  g.open();
  await waitFor(async () => (await asked(t.id)).length > 1, "the edited words");
  assert.deepEqual(await asked(t.id), ["first", "fixed words"]);
  await env.settle(HOME_THREAD_ID);
});

test("written again, a message is still about its task", async () => {
  const t = await asking();
  const { message } = await send("the red one", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  home = { task: t.id };
  await env.client.call("threads.rewind", { thread: HOME_THREAD_ID, message: message.id, text: "the blue one" });
  await env.settle(HOME_THREAD_ID);
  assert.equal(t.answer(), "the blue one");
  assert.deepEqual(await asked(t.id), ["the blue one"], "the version they took back is not kept");
});

test("a card answered under a hold goes on when the hold is answered from Home", async () => {
  const t = await asking();
  await env.client.call("tasks.update", { task: t.id, awaits_owner: true, why: "Not until I check the budget" });
  await env.client.call("runs.respond", { input: t.input.id, text: "the red cover" });
  await env.settle(t.input.thread_id);
  assert.equal(heardIn(t.input.thread_id, "the red cover"), 0);
  home = { task: t.id };
  await send("the budget is fine", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  await env.settle(t.input.thread_id);
  assert.equal(heardIn(t.input.thread_id, "the red cover"), 1);
  assert.equal(heardIn(t.input.thread_id, "the budget is fine"), 1);
});

test("a file sent now does not cut the turn that is answering a task", async () => {
  const t = await asking();
  const data = Buffer.from("# Notes").toString("base64");
  const { media } = await env.client.call("media.upload", { name: "notes.md", mime: "text/markdown", data });
  const g = gate();
  home = { task: t.id, first: g.first };
  await send("the workshop one", { about_task: t.id });
  await g.reached();
  const { message } = await send("something else", { attachments: [media.id], mode: "queue" });
  assert.deepEqual(await env.client.call("runs.send_now", { message: message.id }), { now: false });
  g.open();
  await env.settle(HOME_THREAD_ID);
  assert.equal(t.answer(), "the workshop one");
});

async function resting(change: Record<string, unknown> = {}) {
  const task = await env.client.call("tasks.create", { title: "Banner", description: "Draw it", assignee: "vera" });
  const chat = env.core.store.threads.byTask(task.id)[0]?.id ?? "";
  await env.settle(chat);
  if (Object.keys(change).length) await env.client.call("tasks.update", { task: task.id, ...change });
  return { id: task.id, chat };
}

test("changes asked for on a delivery go back to work with the owner's own words", async () => {
  const t = await resting({ status: "review" });
  home = { task: t.id };
  await send("Use the blue logo instead", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  await env.settle(t.chat);
  assert.equal(heardIn(t.chat, "Use the blue logo instead"), 1);
  assert.notEqual(env.core.store.tasks.get(t.id)?.status, "review");
});

test("a stopped task that waits for nothing keeps the words, and the agent is told they did not go", async () => {
  const t = await resting();
  await env.client.call("tasks.pause", { task: t.id, paused: true });
  home = { task: t.id };
  await send("Use the blue logo instead", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  assert.equal(heardIn(t.chat, "Use the blue logo instead"), 0);
  assert.deepEqual(await asked(t.id), ["Use the blue logo instead"]);
  assert.match(results.at(-1) ?? "", /^not passed on: .*keeps their words/);
});

test("handed over twice in one turn, the words reach the task once", async () => {
  const t = await resting();
  home = { task: t.id, times: 2, between: () => env.settle(t.chat) };
  await send("Leave the prices alone", { about_task: t.id });
  await env.settle(HOME_THREAD_ID);
  await env.settle(t.chat);
  assert.equal(heardIn(t.chat, "Leave the prices alone"), 1);
});
