// Agents that keep asking helpers on a task without finishing a step of its plan pause, and the owner is told; a step
// done starts the count over (DECISIONS.md#d-188).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { waitFor } from "../testkit/platform.ts";
import { stuckTrip } from "./breaker.ts";
import { STUCK_LIMITS } from "./limits.ts";
import { recordVerification } from "./progress.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const refusals: string[] = [];
const llm = scriptedLlm((req, { system, said, afterTool }) => {
  if (system.startsWith("You are Checker")) return say("Checked again: nothing new.");
  const last = String(req.messages.at(-1)?.content ?? "");
  if (afterTool && last.startsWith("refused")) {
    refusals.push(last);
    return say("Paused: I will tell the owner.");
  }
  const twice = /comment twice on (task_\w+)/.exec(said);
  if (twice && system.startsWith("You are Vera")) {
    const tools = req.messages.filter((m) => m.role === "tool").length;
    if (tools < 2) return callTool(`c${tools}`, "task_comment", { task: twice[1], text: `Note ${tools + 1}` });
    return say(last.slice(0, 200));
  }
  // Vera reaches her plan's last step, a check, and asks for it over and over, never marking it done.
  if (system.startsWith("You are Vera") && said.includes("Polish the pointer")) {
    const asked = req.messages.filter((m) => m.role === "tool").length;
    if (!asked) return callTool("p0", "plan", { steps: "- [x] Read the code\n- [~] Check the pointer" });
    return callTool(`d${asked}`, "delegate", {
      worker: { name: "Checker", instructions: "Check the pointer code and report." },
      task: `Check the pointer again (${asked + 1})`,
    });
  }
  return say("ok");
});

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

test("helpers asked again and again with no step done pause the task, and the owner hears it once", async () => {
  const store = env.core.store;
  const task = await env.client.call("tasks.create", {
    title: "Polish the pointer",
    goal: "The pointer moves smoothly",
    description: "Polish the pointer.",
    assignee: "vera",
  });
  await waitFor(() => refusals.length > 0, "the delegation past the limit is refused", { ms: 20_000 });
  assert.match(refusals[0] ?? "", /without finishing a step of its plan/);
  const work = store.threads.byTask(task.id)[0];
  assert.ok(work);
  // It paused at the limit: no helper started past it.
  // The same helper goes on in one session (D-190): its turns, not its sessions, are what count.
  const helperRuns = store.threads.children(work.id).flatMap((id) => store.runs.list(id));
  assert.equal(helperRuns.length, STUCK_LIMITS.runs);
  const trip = stuckTrip(store, work.id);
  assert.equal(trip?.by, "runs");
  // The owner sees why in the chat, with the way to go on, and once in the tray.
  const notice = store.messages
    .list(work.id, 100)
    .flatMap((m) => m.parts)
    .find((p) => p.type === "notice" && p.code === "breaker.held");
  assert.equal(notice?.type === "notice" && notice.vars?.variant, "progressRuns");
  assert.equal(notice?.type === "notice" && notice.vars?.stuck, "Polish the pointer");
  const told = () =>
    store.notifications.list({ unreadOnly: false, limit: 200 }).filter((n) => n.ref === `stuck:${task.id}`);
  assert.equal(told().length, 1);
  await env.settle(work.id);
  assert.equal(told().length, 1, "told once for this stretch");
});

test("verification and completed plan milestones reset the guard, but repeated checks and plan rewrites do not", async () => {
  const store = env.core.store;
  const task = store.tasks.list({ state: "open", limit: 50 }).find((t) => t.title === "Polish the pointer");
  assert.ok(task);
  const work = store.threads.byTask(task.id)[0]?.id ?? "";
  await env.client.call("tasks.update", { task: task.id, plan: "- [ ] Read the code\n- [ ] Smooth it" });
  assert.ok(stuckTrip(store, work), "a plan with nothing done is no progress");
  const at = store.runs.list(work)[0]?.ended_at;
  assert.ok(at);
  assert.equal(recordVerification(store, work, "scout", at), false, "another agent cannot renew the guard");
  assert.equal(recordVerification(store, work, "vera", at), true);
  assert.equal(stuckTrip(store, work), undefined);
  assert.equal(recordVerification(store, work, "vera", at), false);
  await env.client.call("tasks.update", {
    task: task.id,
    plan: "- [x] Read the code\n- [x] Check the pointer\n- [~] Publish",
  });
  const milestone = store.threads.context(task.thread_id).progress_at;
  assert.ok(milestone && milestone >= at);
  assert.equal(recordVerification(store, work, "vera", milestone), true);
});

test("the owner can disable the progress guard without changing the unattended budget", async () => {
  const before = await env.client.call("agents.limits", {});
  assert.deepEqual(before.stuck, STUCK_LIMITS);
  await env.client.call("agents.set_limits", { stuck: { runs: 0, tokens: 0 } });
  try {
    await env.client.call("agents.set_limits", { runs: before.runs, tokens: before.tokens });
    const saved = await env.client.call("agents.limits", {});
    assert.deepEqual(saved.stuck, { runs: 0, tokens: 0 });
    assert.deepEqual([saved.runs, saved.tokens], [before.runs, before.tokens]);
  } finally {
    await env.client.call("agents.set_limits", { stuck: before.stuck });
  }
});

test("repeated calls to the removed comment tool never create steps, root messages or history", async () => {
  const task = await env.client.call("tasks.create", { title: "Pick the palette", description: "Choose colors." });
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "vera" });
  await env.client.call("threads.send", { thread: chat.id, text: `comment twice on ${task.id}` });
  const { messages } = await env.settle(chat.id);
  const notes = env.core.store.messages
    .list(task.thread_id, 50)
    .map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join(""));
  assert.deepEqual(notes, []);
  assert.match(JSON.stringify(messages.at(-1)?.parts), /unknown tool.*task_comment/);
  assert.equal(env.core.store.tasks.events(task.id).filter((e) => e.op === "comment").length, 0);
  assert.deepEqual(
    env.core.store.runs.list(chat.id).flatMap((r) => env.core.store.runs.steps(r.id)),
    [],
  );
});
