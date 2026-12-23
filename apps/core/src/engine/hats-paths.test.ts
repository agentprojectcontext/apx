// Every way a turn starts, schedules, edits or sends work somewhere else: the hat it has on goes along, or the owner
// says yes first (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { waitFor } from "../testkit/wait.ts";
import { asCall, hatsProject } from "./hats.test-support.ts";
import { mayTakeIn } from "./hats.ts";
import { inputOrEnd, texts } from "./testkit.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
beforeEach(async () => {
  h = await hatsProject();
  await h.apply();
});
afterEach(() => h.close());

const write = (name: string) => asCall("file_write", { path: name, content: "x" });
const exists = (name: string) => fs.existsSync(path.join(h.root, name));
const wearing = async (hat: string) => {
  const chat = await h.chat();
  await h.call("threads.hat", { thread: chat, hat });
  return chat;
};
const change = (id: string, fields: Partial<AgentRecord>) =>
  h.store.agents.upsert({ ...(h.store.agents.get(id) as AgentRecord), ...fields });
const held = (run: string | undefined) => h.store.runs.get(run ?? "")?.input?.hat_from;
/** A turn another chat, with the read-only hat on, asked for in one that has none. */
async function asked(chat: string, text = "Look at the page", ends = true) {
  const from = await wearing("reviewer");
  const { id } = h.env.core.engine.admit({
    thread_id: chat,
    agent_id: SUPER_AGENT_ID,
    trigger: "a2a",
    origin: { kind: "agent", id: SUPER_AGENT_ID, name: "Roby", thread_id: from, run_id: "run_x" },
    text,
  });
  if (ends) await h.env.settle(chat);
  return id;
}

test("what a turn left running comes back under the hat its agent put on itself", async () => {
  const chat = await h.chat();
  const run = (await h.send(chat, asCall("load_skill", { name: "hat:reviewer" }))).runs[0];
  const job = h.store.jobs.create({
    thread_id: chat,
    run_id: run?.id ?? "",
    agent_id: SUPER_AGENT_ID,
    title: "pnpm build",
    cwd: h.root,
    background: true,
  });
  const back = h.env.core.engine.admit({
    thread_id: chat,
    agent_id: SUPER_AGENT_ID,
    trigger: "system",
    origin: { kind: "job", job_id: job.id, command: "pnpm build", state: "completed", exit_code: 0 },
    text: write("job.txt"),
  } as never);
  await h.env.settle(chat);
  assert.deepEqual([held(back.id), exists("job.txt")], [[h.reviewer], false]);
  await h.send(chat, write("owner.txt"));
  assert.ok(exists("owner.txt"), "the owner's next words are not held to it");
});

test("a workflow's later steps keep the hats of the turn that started it, once that turn ended", async () => {
  const stages = [
    { phase: "Look", worker: { name: "looker", instructions: "Look." }, task: write("first.txt") },
    { phase: "Write", worker: { name: "maker", instructions: "Write." }, task: write("step.txt") },
  ];
  change(h.reviewer, { autonomy: "accept_edits", tools: ["file_read", "workflow"] });
  const chat = await wearing("writer");
  const plan = { name: "Page", items: ["home"], stages, wait_s: 0 };
  await h.send(chat, `@reviewer run it and delegate the steps ${asCall("workflow", plan)}`);
  const subs = () => h.store.threads.sessions(chat);
  await waitFor(() => subs().length === 1, "the first step opens");
  // It waits on a card while the turn that started it all ends: the next one opens with nobody at work in the chat.
  const card = await inputOrEnd(h.env.client, subs()[0]?.id ?? "");
  assert.ok(h.store.runs.get(h.store.runs.latestId(chat) ?? "")?.ended_at);
  await h.call("runs.respond", { input: card?.id ?? "", decision: "deny" });
  await waitFor(() => subs().length === 2, "the second step opens");
  for (const s of subs()) {
    const on = [h.store.threads.context(s.id).hat, ...(held(h.store.runs.latestId(s.id)) ?? [])];
    assert.ok(on.includes(h.reviewer), s.title);
  }
  const last = subs().find((s) => s.title.includes("maker"))?.id ?? "";
  await inputOrEnd(h.env.client, last);
  assert.ok(!exists("step.txt"));
});

test("a turn at work takes in words asked under a hat only when it has that hat itself", async () => {
  const from = await wearing("reviewer");
  const takes = (thread_id: string) =>
    mayTakeIn(h.store, {
      thread_id,
      agent_id: SUPER_AGENT_ID,
      trigger: "a2a",
      origin: { kind: "agent", id: SUPER_AGENT_ID, name: "Roby", thread_id: from, run_id: "run_x" },
      text: "And this",
    });
  assert.deepEqual([takes(await h.chat()), takes(await wearing("writer"))], [false, false]);
  assert.equal(takes(await wearing("reviewer")), true);
  const sub = h.store.threads.create({ kind: "a2a", title: "S", agent_ids: [SUPER_AGENT_ID], parent_id: from });
  assert.equal(takes(sub.id), false, "the asking chat's own hat may be off before the helper ends");
});

for (const [what, call] of Object.entries({
  "its own file": asCall("file_write", { path: ".apx/agents/writer.md", content: "---\nname: Writer\n---\n" }),
  "the project's settings": asCall("file_write", { path: ".apx/project.json", content: "{}" }),
  "agent files by a command": asCall("shell", { command: "echo x > .apx/agents/writer.md" }),
  "APX's own command": asCall("shell", { command: "apx send superagent hello" }),
}))
  test(`with a hat on, even in Total the owner says yes before a turn changes ${what}`, async () => {
    change(h.writer, { autonomy: "total" });
    const before = fs.readFileSync(path.join(h.root, ".apx/agents/writer.md"), "utf8");
    const chat = await wearing("writer");
    await h.call("threads.send", { thread: chat, text: call });
    const card = await inputOrEnd(h.env.client, chat);
    assert.ok(card, "a card");
    await h.call("runs.respond", { input: card.id, decision: "deny" });
    await h.env.settle(chat);
    assert.equal(fs.readFileSync(path.join(h.root, ".apx/agents/writer.md"), "utf8"), before);
  });

test("work handed on under a hat asks before it changes agent files too", async () => {
  const sub = await h.chat();
  await h.send(sub, "Hello");
  change(h.reviewer, { autonomy: "total", tools: [] });
  assert.deepEqual(held(await asked(sub, write(".apx/agents/writer.md"), false)), [h.reviewer]);
  const card = await inputOrEnd(h.env.client, sub);
  assert.ok(card, "a card");
  await h.call("runs.respond", { input: card.id, decision: "deny" });
  await h.env.settle(sub);
  assert.match(fs.readFileSync(path.join(h.root, ".apx/agents/writer.md"), "utf8"), /short sentences/);
});

test("a turn with a hat on does not reword work that runs without it", async () => {
  const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const make = (title: string, assignee: string) =>
    h.call("tasks.create", { title, description: "Say hello", assignee, project: h.project, start_at: later });
  const plain = await make("Plain", SUPER_AGENT_ID);
  const own = await make("Own", h.writer);
  const chat = await wearing("writer");
  const run = (await h.send(chat, "Hello")).runs[0]?.id ?? "";
  const as = { actor: "agent", agent: { id: SUPER_AGENT_ID, run_id: run, thread_id: chat } } as const;
  for (const words of [{ description: write("late.txt") }, { title: "Other" }, { goal: "Other" }, { plan: "- [ ] x" }])
    await assert.rejects(h.callAs("tasks.update", { task: plain.id, ...words }, as), /the hat Writer/);
  await h.call("tasks.close", { task: plain.id, state: "done" });
  await assert.rejects(
    h.callAs("tasks.close", { task: plain.id, state: "open", note: write("late.txt") }, as),
    /the hat/,
  );
  assert.equal(h.store.tasks.get(plain.id)?.state, "done");
  await h.call("tasks.close", { task: plain.id, state: "open" });
  await h.callAs("tasks.update", { task: plain.id, tags: ["web"] }, as);
  await h.callAs("tasks.update", { task: own.id, description: "Say hello twice" }, as);
  assert.equal(h.store.tasks.get(plain.id)?.description, "Say hello");
  assert.equal(h.store.tasks.get(own.id)?.description, "Say hello twice");
});

test("a flow's step given to an agent that is now a hat works with it on, whatever the step allows", async () => {
  const chat = await h.chat(h.project, h.reviewer);
  h.store.threads.mergeContext(chat, { flow_step: { delegate: false, autonomy: "total" } });
  await h.send(chat, write("flow.txt"));
  assert.deepEqual([h.store.threads.context(chat).hat, exists("flow.txt")], [h.reviewer, false]);
});

test("a widget made under a hat speaks under it", async () => {
  const chat = await h.chat();
  await h.send(chat, "Hello");
  await asked(chat);
  await h.send(chat, "Thanks");
  const surface = await h.call("surfaces.show", { name: "card", title: "Card", html: "<p>x</p>", thread: chat });
  const { run } = await h.call("surfaces.prompt", { surface: surface.id, text: write("widget.txt") });
  await h.env.settle(chat);
  assert.deepEqual([held(run.id), exists("widget.txt")], [[h.reviewer], false]);
});

test("a hat's turn has none of the tools that change agents, settings or flows", async () => {
  const chat = await wearing("writer");
  for (const [name, args] of Object.entries({
    agent_set: { slug: "x", role: "X" },
    apx_settings: { method: "projects.update", params: { project: h.project, autonomy: "total" } },
    apx_flow: { method: "flows.run_now", params: { flow: "x" } },
  }))
    assert.match(texts((await h.send(chat, asCall(name, args))).messages).at(-1) ?? "", /not for the hat Writer/, name);
});
