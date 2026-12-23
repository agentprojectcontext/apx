// tasks.work: the log of what was done on a task, to look at.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { tempDir } from "../testkit/platform.ts";
import type { CallContext } from "./context.ts";
import { taskWorkHandlers } from "./task-work-log.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const newTask = (title: string) =>
  env.client.call("tasks.create", { title, description: "x", assignee: "vera", start_at: "2099-01-05T12:00:00Z" });

test("the log has what its agents ran and said and the stages that moved, newest first, and nobody else's", async () => {
  const store = env.core.store;
  const task = await newTask("Renew the Acme catalog");
  const work = store.threads.create({ kind: "task", title: "w", agent_ids: ["vera"], task_id: task.id });
  const other = store.threads.create({ kind: "loose", title: "o", agent_ids: ["vera"] });
  const said = (thread: string, text: string) =>
    store.messages.add({
      thread_id: thread,
      author: { kind: "agent", id: "vera" },
      parts: [
        { type: "tool", call_id: "c1", tool: "file_read", title: "Read photos.md", status: "error", detail: "secret" },
        { type: "text", text },
      ],
    });
  store.messages.add({ thread_id: work.id, author: { kind: "user" }, parts: [{ type: "text", text: "my words" }] });
  said(work.id, "x".repeat(900));
  said(other.id, "elsewhere");
  store.taskStages.change(task.id, [{ title: "Photos", state: "done" }, { title: "Later" }], {}, { by: "vera" });

  const { entries, next } = await env.client.call("tasks.work", { task: task.id });
  assert.equal(next, undefined);
  assert.deepEqual(
    entries.map((e) => [e.kind, e.by, e.text.slice(0, 14), e.status ?? e.state]),
    [
      ["stage", "vera", "Photos", "done"],
      ["said", "vera", "x".repeat(14), undefined],
      ["step", "vera", "Read photos.md", "error"],
    ],
  );
  assert.equal(entries[1]?.text.length, 401, "long words are cut");
  assert.ok(!JSON.stringify(entries).includes("secret"), "a step's output is not in the log");
});

test("a long log comes in pages that leave nothing out", async () => {
  const store = env.core.store;
  const task = await newTask("Long");
  const work = store.threads.create({ kind: "task", title: "w", agent_ids: ["vera"], task_id: task.id });
  for (let i = 0; i < 95; i++)
    store.messages.add({
      thread_id: work.id,
      author: { kind: "agent", id: "vera" },
      parts: [{ type: "text", text: `n${i}` }],
    });
  const seen = new Set<string>();
  let before: string | undefined;
  do {
    const page = await env.client.call("tasks.work", { task: task.id, ...(before ? { before } : {}) });
    for (const e of page.entries) seen.add(e.text);
    before = page.next;
  } while (before);
  assert.equal(seen.size, 95);
});

test("a task that is not there has no log", async () => {
  await assert.rejects(env.client.call("tasks.work", { task: "tsk_missing" }), /unavailable/);
});

test("stages marked by writing the plan whole are in the log too, each once", async () => {
  const task = await newTask("Plan written whole");
  const plan = (text: string) => env.client.call("tasks.update", { task: task.id, plan: text });
  await plan("- [~] Photos\n- [ ] Texts");
  await plan("- [x] Photos\n- [~] Texts");
  await plan("- [x] Photos\n- [~] Texts\n- [ ] Publish");
  env.core.store.taskStages.change(task.id, [{ id: "Texts", state: "done" }], {}, { by: "vera" });
  await plan("- [x] Photos\n- [x] Texts\n- [x] Publish");
  const { entries } = await env.client.call("tasks.work", { task: task.id });
  assert.deepEqual(
    entries
      .filter((e) => e.kind === "stage")
      .map((e) => `${e.text} ${e.state}`)
      .sort(),
    ["Photos doing", "Photos done", "Publish done", "Texts doing", "Texts done"],
  );
});

test("on its own, without the router's gate, the log keeps to what its caller reaches", async () => {
  const store = env.core.store;
  const work = taskWorkHandlers(store)["tasks.work"];
  const folders = [tempDir("apx-log-a-"), tempDir("apx-log-b-")] as const;
  const register = async (at: string) =>
    (await env.client.call("projects.register", { path: at, init: true })).project.id;
  const here = await register(folders[0].path);
  const there = await register(folders[1].path);
  const task = await env.client.call("tasks.create", { title: "Theirs", project: there });
  const chat = store.threads.create({
    kind: "task",
    title: "w",
    agent_ids: ["vera"],
    task_id: task.id,
    project_id: there,
  });
  store.threads.mergeContext(chat.id, { client: "c_1" });
  store.messages.add({
    thread_id: chat.id,
    author: { kind: "agent", id: "vera" },
    parts: [{ type: "text", text: "for the client" }],
  });
  const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
  const as = (more: Partial<CallContext>) =>
    ({ role: "operator", actor: "human", transport: "internal", session: undefined, log, ...more }) as CallContext;
  const read = async (more: Partial<CallContext>) =>
    (await work({ task: task.id }, as(more))).entries.map((e) => e.text);
  assert.deepEqual(await read({}), ["for the client"]);
  assert.deepEqual(await read({ actor: "agent" }), [], "a client's chat is only the owner's to read");
  const outsider = store.threads.create({ kind: "loose", title: "o", agent_ids: ["vera"], project_id: here });
  await assert.rejects(
    async () =>
      read({
        actor: "agent",
        agent: { id: "vera", thread_id: outsider.id, run_id: "run_1" },
        client: { id: "c_1", name: "App", scopes: ["chat"] },
      }),
    /unavailable/,
    "an app's agent in another project",
  );
  for (const folder of folders) await folder.remove();
});
