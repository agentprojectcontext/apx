// threads.send about_task: the owner writes about a task from another chat, and the agent there reads how it stands
// (DECISIONS.md#d-323).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ownerAccepts, proposalCards } from "../domain/owner-yes.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";

const read: string[] = [];
const llm = scriptedLlm((req, { said, afterTool }) => {
  if (afterTool) return say("done");
  read.push(String(req.messages.findLast((m) => m.role === "user")?.content ?? ""));
  if (said.includes("suggest a cleanup"))
    return callTool("c1", "task_create", {
      title: "Clean the old photos",
      description: "Remove duplicates",
      goal: "No duplicates",
      assignee: "vera",
      propose: true,
    });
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

const send = async (thread: string, text: string, about_task?: string) => {
  const sent = await env.client.call("threads.send", { thread, text, ...(about_task ? { about_task } : {}) });
  await env.settle(thread);
  return sent;
};

test("the owner's words about a task reach Home's agent with how it stands, as outside data, and only that turn", async () => {
  const task = await env.client.call("tasks.create", { title: "Renew the Acme catalog", stages: ["Check photos"] });
  env.core.store.tasks.change(task.id, { summary: "14 photos are blurry." }, "vera");
  await send(HOME_THREAD_ID, "how is it going?", task.id);
  const turn = read.at(-1) ?? "";
  assert.match(turn, new RegExp(`\\[about a task\\]\\nThe owner's message is about task ${task.id}: open`));
  assert.match(
    turn,
    /<task[^>]*trust="untrusted">\nRenew the Acme catalog\nWhere it stands: 14 photos are blurry\.\n- \[ \] Check photos/,
  );
  await send(HOME_THREAD_ID, "and the weather?");
  assert.doesNotMatch(read.at(-1) ?? "", /about a task/);
});

test("a yes written about a task accepts no card in the chat; the same yes without it does", async () => {
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Photos" });
  await send(chat.id, "suggest a cleanup");
  const proposal = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Clean the old photos");
  assert.ok(proposal?.proposed);
  assert.equal(proposalCards(env.core.store, chat.id, proposal).length, 1);
  const other = await env.client.call("tasks.create", { title: "Another one" });
  for (const about of [other.id, proposal.id]) {
    const sent = await send(chat.id, "yes", about);
    assert.equal(ownerAccepts(env.core.store, { thread_id: chat.id, run_id: sent.run.id }, proposal), false);
  }
  const plain = await send(chat.id, "yes");
  assert.equal(ownerAccepts(env.core.store, { thread_id: chat.id, run_id: plain.run.id }, proposal), true);
});

test("only the owner writes about a task, never in the chat that works it nor about one out of reach", async () => {
  const task = await env.client.call("tasks.create", { title: "Count stock", description: "Count", assignee: "vera" });
  const work = env.core.store.threads.byTask(task.id)[0]?.id ?? "";
  assert.ok(work);
  await env.settle(work);
  await assert.rejects(send(work, "faster", task.id), /main chat/);
  await assert.rejects(send(HOME_THREAD_ID, "hi", "task_missing"), /task_missing/);
  const agent = { id: "superagent", thread_id: HOME_THREAD_ID, run_id: "run_x" };
  const r = await env.core.dispatch(
    "threads.send",
    { thread: HOME_THREAD_ID, text: "go", about_task: task.id },
    {
      role: "operator",
      actor: "agent",
      transport: "internal",
      session: undefined,
      log: createLog("test", true),
      agent,
    },
    "about-agent",
  );
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error.message : "", /only the owner/);
});
