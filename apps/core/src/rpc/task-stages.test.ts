import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Task } from "@apx/protocol";
import type { Origin } from "../domain/runs.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { waitFor } from "../testkit/platform.ts";
import type { CallContext } from "./context.ts";
import { KEEP_DELETED_MS, purgeDeletedTasks } from "./task-hold.ts";

let env: Awaited<ReturnType<typeof startCore>>;
let calls = 0;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("Ready.")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

/** A call as an agent's turn makes it, started by `origin`. */
const asAgent = (thread_id: string, id = "superagent", origin: Origin = { kind: "user" }): CallContext => {
  const run = env.core.store.runs.create({
    thread_id,
    agent_id: id,
    trigger: "user",
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
    input: { text: "go on", origin },
  });
  return {
    role: "operator",
    actor: "agent",
    transport: "internal",
    session: undefined,
    log: createLog("test", true),
    agent: { id, thread_id, run_id: run.id },
  };
};
const chat = () => env.core.store.threads.create({ kind: "loose", title: "Work", agent_ids: ["superagent"] }).id;
const keep = async (params: object, ctx: CallContext) => {
  const r = await env.core.dispatch("tasks.stages", params, ctx, `stages-${++calls}`);
  if (!r.ok) throw new Error(r.error.message);
  return r.result as { task: Task; stages: Array<{ id: string; title: string; state: string; done_at?: string }> };
};
const newTask = (title: string) => env.client.call("tasks.create", { title });

test("an agent adds stages and changes one by its id; the rest, its evidence and the plan follow", async () => {
  const task = await newTask("Renew the Acme catalog");
  const ctx = asAgent(chat());
  const first = await keep(
    {
      task: task.id,
      summary: "Checking the photos.",
      icon: "image",
      stages: [
        {
          title: "Check photos",
          state: "doing",
          evidence: [{ kind: "url", ref: "https://example.com/a", label: "List" }],
        },
        { title: "Publish" },
        { title: "Write texts", state: "doing" },
      ],
    },
    ctx,
  );
  assert.equal(first.task.summary, "Checking the photos.");
  assert.equal(first.task.icon, "image");
  assert.deepEqual(first.task.stage_counts, { pending: 1, doing: 2, done: 0 }, "several can be under way at once");
  const [photos, publish, texts] = first.stages;
  assert.ok(photos && publish && texts);
  const next = await keep(
    {
      task: task.id,
      stages: [
        { id: photos.id, state: "done", note: "14 are blurry" },
        { id: publish.id, after: texts.id },
      ],
    },
    ctx,
  );
  assert.deepEqual(
    next.stages.map((s) => [s.id, s.state]),
    [
      [photos.id, "done"],
      [texts.id, "doing"],
      [publish.id, "pending"],
    ],
  );
  assert.ok(next.stages[0]?.done_at);
  assert.equal(next.task.plan, "- [x] Check photos\n- [~] Write texts\n- [ ] Publish");
  const got = await env.client.call("tasks.get", { task: task.id });
  assert.equal(got.stages[0]?.evidence[0]?.label, "List");
  assert.equal(got.stages[0]?.note, "14 are blurry");
  assert.equal(got.task.summary, "Checking the photos.", "a change that does not name it leaves it");
});

test("a plan written whole keeps the stages it still names, with their evidence", async () => {
  const task = await newTask("Plan and stages are one");
  const ctx = asAgent(chat());
  const evidence = [{ kind: "url", ref: "https://example.com/b", label: "Report" }];
  const { stages } = await keep({ task: task.id, stages: [{ title: "Read", evidence }, { title: "Old idea" }] }, ctx);
  await env.client.call("tasks.update", { task: task.id, plan: "- [ ] New step\n- [x] Read" });
  const got = await env.client.call("tasks.get", { task: task.id });
  assert.deepEqual(
    got.stages.map((s) => [s.title, s.state]),
    [
      ["New step", "pending"],
      ["Read", "done"],
    ],
  );
  assert.equal(got.stages[1]?.id, stages[0]?.id);
  assert.equal(got.stages[1]?.evidence.length, 1);
});

test("a plan of free text is lost neither by its first stage nor by a new note", async () => {
  const task = await newTask("A plan in words");
  const words = "First the photos.\n- [ ] Then the texts\nAsk Northwind about sizes";
  await env.client.call("tasks.update", { task: task.id, plan: words });
  const ctx = asAgent(chat());
  const { stages } = await keep({ task: task.id, stages: [{ title: "Publish" }] }, ctx);
  assert.equal((await env.client.call("tasks.get", { task: task.id })).stages[0]?.note, words);
  await keep({ task: task.id, stages: [{ id: stages[0]?.id, note: "Photos done" }] }, ctx);
  const { events } = await env.client.call("tasks.get", { task: task.id });
  assert.ok(events.some((e) => e.data.plan_before === words));
});

test("a call that cannot be applied whole changes nothing", async () => {
  const task = await newTask("All or none");
  const ctx = asAgent(chat());
  await assert.rejects(
    keep({ task: task.id, stages: [{ title: "One" }, { id: "stg_missing", state: "done" }] }, ctx),
    /stg_missing/,
  );
  assert.deepEqual((await env.client.call("tasks.get", { task: task.id })).stages, []);
  await assert.rejects(keep({ task: task.id, stages: [{ state: "done" }] }, ctx), /title/);
  const other = await newTask("Another task");
  const { stages } = await keep({ task: other.id, stages: [{ title: "Theirs" }] }, ctx);
  await assert.rejects(keep({ task: task.id, stages: [{ id: stages[0]?.id, state: "done" }] }, ctx), /on this task/);
});

test("nobody outside writes stages: not an app, a contact, mail, nor the owner's own screens", async () => {
  const task = await newTask("Kept by its agent");
  const stages = [{ title: "Injected" }];
  await assert.rejects(env.client.call("tasks.stages", { task: task.id, stages }), /working for the owner/);
  const app: CallContext = { ...asAgent(chat()), client: { id: "cli_1", name: "App", scopes: ["chat"] } };
  await assert.rejects(keep({ task: task.id, stages }, app), /outside what App may do/);
  await assert.rejects(
    keep({ task: task.id, stages }, asAgent(chat(), "superagent", { kind: "mail", count: 1 })),
    /owner/,
  );
  const contact: Origin = {
    kind: "channel",
    channel: "telegram",
    conversation: "c1",
    person_id: "per_1",
    name: "Robin",
    role: "contact",
  };
  const fromContact = asAgent(chat(), "superagent", contact);
  await assert.rejects(keep({ task: task.id, stages }, fromContact), /owner/);
  const relayed: Origin = {
    kind: "agent",
    id: "superagent",
    name: "Super",
    thread_id: fromContact.agent?.thread_id ?? "",
    run_id: fromContact.agent?.run_id ?? "",
  };
  await assert.rejects(keep({ task: task.id, stages }, asAgent(chat(), "vera", relayed)), /owner/);
  assert.deepEqual((await env.client.call("tasks.get", { task: task.id })).stages, []);
});

test("a stage links only to what its agent can read, and a page by a plain address", async () => {
  const task = await newTask("Evidence");
  const store = env.core.store;
  const ctx = asAgent(chat());
  const app = store.threads.create({ kind: "loose", title: "An app's chat", agent_ids: ["superagent"] });
  store.threads.mergeContext(app.id, { client: "cli_1" });
  const link = (kind: string, ref: string) =>
    keep({ task: task.id, stages: [{ title: "Look", evidence: [{ kind, ref, label: "See" }] }] }, ctx);
  await assert.rejects(link("thread", app.id), /chat/);
  await assert.rejects(link("message", "msg_none"), /message/);
  await assert.rejects(link("routine", "rtn_none"), /routine/);
  await assert.rejects(link("url", "javascript:alert(1)"), /http/);
  await assert.rejects(link("url", "https://user:pass@example.com"), /http/);
  assert.equal((await link("thread", chat())).stages.length, 1);
});

test("changing a proposal's stages makes it another version than the one the owner read", async () => {
  const store = env.core.store;
  const task = await env.client.call("tasks.create", {
    title: "Update the prices",
    description: "Compare both lists",
    assignee: "vera",
    propose: true,
  });
  await waitFor(() => Date.now() > Date.parse(task.updated_at), "a later moment");
  await keep({ task: task.id, stages: [{ title: "Delete the old list" }] }, asAgent(chat()));
  await assert.rejects(
    env.client.call("tasks.update", { task: task.id, proposed: false, proposal_updated_at: task.updated_at }),
    /changed/,
  );
  assert.equal(store.tasks.get(task.id)?.proposed, true);
});

test("a closed task keeps its stages as they were, and they go for good with it", async () => {
  const task = await newTask("Finished");
  const ctx = asAgent(chat());
  await keep({ task: task.id, stages: [{ title: "Only one", state: "done" }] }, ctx);
  await env.client.call("tasks.close", { task: task.id, state: "done" });
  await assert.rejects(keep({ task: task.id, stages: [{ title: "Late" }] }, ctx), /closed/);
  assert.equal((await env.client.call("tasks.get", { task: task.id })).stages.length, 1);
  await env.client.call("tasks.delete", { task: task.id });
  await purgeDeletedTasks(env.core.store, env.home, new Date(Date.now() + KEEP_DELETED_MS + 1000));
  assert.deepEqual(env.core.store.taskStages.list(task.id), []);
});
