// A project's switch to one agent with hats: what it says it will change, what it changes, and its undo
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import { APX_DIR } from "../apc/folder.ts";
import { hatsProject, TEAM } from "../engine/hats.test-support.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
before(async () => {
  h = await hatsProject();
});
after(() => h.close());

type Built = Awaited<ReturnType<typeof build>>;
let p: Built;
let n = 0;

/** A project with everything an agent leaves behind: chats, a group, tasks, notes and a routine. */
async function build() {
  const name = `Acme ${++n}`;
  const { root, project } = await h.register(name, TEAM);
  const { store } = h;
  const id = (slug: string) => store.agents.list().find((a) => a.project_id === project && a.slug === slug)?.id ?? "";
  const writer = id("writer");
  const reviewer = id("reviewer");
  const chat = store.threads.create({ kind: "agent", title: "Copy", agent_ids: [writer], project_id: project });
  store.messages.add({
    thread_id: chat.id,
    author: { kind: "agent", id: writer },
    parts: [{ type: "text", text: "A draft" }],
  });
  const asked = store.threads.create({
    kind: "a2a",
    title: "Writer → Reviewer",
    agent_ids: [reviewer, writer],
    project_id: project,
    parent_id: chat.id,
  });
  const talk = store.threads.create({ kind: "task", title: "Home page", agent_ids: [writer], project_id: project });
  const task = store.tasks.create({
    title: "Home page",
    status: "todo",
    project_id: project,
    assignee: writer,
    thread_id: talk.id,
    by: "owner",
  });
  store.tasks.change(task.id, { reviewer }, "owner");
  const note = store.memories.add({
    scope: "agent",
    project_id: project,
    agent_id: writer,
    text: "The brand never uses exclamation marks",
    source: "agent",
  });
  store.agents.upsert({ id: "vera", name: "Vera", role: "Helper", kind: "agent", browser_profile: "shared" });
  const apart = store.memories.add({
    scope: "agent",
    project_id: project,
    agent_id: "vera",
    text: `The launch of ${name} moved to Monday`,
    source: "agent",
  });
  const routine = store.routines.create({
    name: "Weekly review",
    agent_id: reviewer,
    project_id: project,
    action: "agent",
    prompt: "Read the copy",
    schedule: { kind: "every", minutes: 60 },
    enabled: false,
    next_run_at: undefined,
    call_model: "always",
    anchor: false,
  });
  return { root, project, writer, reviewer, chat, asked, talk, task, note, apart, routine };
}
beforeEach(async () => {
  p = await build();
});

/** Every row the switch may touch, as stored. */
function rows() {
  const all = (table: "agents" | "tasks" | "threads" | "memories" | "routines" | "projects") =>
    h.db
      .prepare(`SELECT * FROM ${table} ORDER BY id`)
      .all()
      .map(({ updated_at: _u, ...r }) => ({ ...r }));
  return {
    agents: all("agents"),
    tasks: all("tasks"),
    threads: all("threads"),
    memories: all("memories"),
    routines: all("routines"),
    projects: all("projects"),
  };
}

test("the preview counts what moves, says what blocks it, and changes nothing", async () => {
  const was = rows();
  const seen = await h.call("projects.hats_preview", { project: p.project });
  assert.deepEqual(
    seen.hats.map((x) => [x.slug, x.mode, x.tools, x.skills]),
    [
      ["reviewer", "plan", ["file_read"], undefined],
      ["writer", undefined, undefined, ["house-style"]],
    ],
  );
  assert.equal(seen.agent?.id, SUPER_AGENT_ID);
  assert.deepEqual(
    { notes: seen.notes, apart: seen.notes_apart, tasks: seen.tasks, chats: seen.chats, read: seen.chats_read_only },
    { notes: 1, apart: 1, tasks: 1, chats: 2, read: 1 },
  );
  assert.deepEqual(seen.routines, [{ id: p.routine.id, name: "Weekly review", hat: p.reviewer, asks_more: false }]);
  assert.deepEqual(seen.blockers, []);
  assert.doesNotMatch(JSON.stringify(seen), /exclamation|A draft|moved to Monday/);
  assert.deepEqual(rows(), was);
});

test("each agent becomes a hat under its own id and what was its goes to the project, marked", async () => {
  const receipt = await h.apply(p.project);
  assert.deepEqual([receipt.state, receipt.hats, receipt.notes, receipt.tasks, receipt.chats], ["on", 2, 1, 1, 2]);
  const { store } = h;
  assert.ok(!store.agents.list().some((a) => a.project_id === p.project), "no agent of the project is left at work");
  assert.deepEqual(
    (await h.call("projects.hats", { project: p.project })).hats.map((x) => x.id).sort(),
    [p.reviewer, p.writer].sort(),
  );

  const task = store.tasks.get(p.task.id);
  assert.deepEqual([task?.assignee, task?.hat, task?.reviewer], [SUPER_AGENT_ID, p.writer, undefined]);
  assert.ok(task?.agents?.includes(p.writer), "who worked still points at it");

  const note = store.memories.get(p.note.id);
  assert.deepEqual(
    [note?.scope, note?.project_id, note?.agent_id, note?.hat],
    ["project", p.project, undefined, p.writer],
  );
  assert.equal(store.memories.get(p.apart.id)?.agent_id, "vera", "a global agent's note stays apart");

  const chat = store.threads.get(p.chat.id);
  assert.deepEqual([chat?.agent_ids, chat?.hat], [[SUPER_AGENT_ID], p.writer]);
  const { messages } = await h.call("threads.get", { thread: p.chat.id });
  assert.deepEqual(messages[0]?.author, { kind: "agent", id: p.writer }, "what was said keeps its author");
  assert.equal(store.routines.get(p.routine.id)?.agent_id, p.reviewer);

  await assert.rejects(h.call("threads.send", { thread: p.asked.id, text: "Go on" }), /kept to read/);
  assert.ok(fs.existsSync(path.join(p.root, APX_DIR, "agents", "writer.md")), "its file stays where it was");
});

test("undoing brings every agent back with what was theirs", async () => {
  const was = rows();
  await h.apply(p.project);
  const back = await h.call("projects.hats_restore", { project: p.project });
  assert.deepEqual([back.state, back.kept], ["restored", 0]);
  assert.deepEqual(rows(), was);
  assert.deepEqual(await h.call("projects.hats_restore", { project: p.project }), back, "undoing twice is once");
  assert.equal((await h.apply(p.project)).state, "on", "and it can be switched again");
});

test("undoing leaves what changed since as it is now", async () => {
  await h.apply(p.project);
  h.store.tasks.change(p.task.id, { assignee: "vera" }, "owner");
  const back = await h.call("projects.hats_restore", { project: p.project });
  assert.equal(back.kept, 1);
  assert.equal(h.store.tasks.get(p.task.id)?.assignee, "vera");
  assert.deepEqual(h.store.threads.get(p.chat.id)?.agent_ids, [p.writer]);
});

test("the same yes twice is one switch, an old one is refused, and so is one of a project that changed", async () => {
  const seen = await h.call("projects.hats_preview", { project: p.project });
  const yes = { project: p.project, id: seen.id, revision: seen.revision };
  const other = h.store.threads.create({ kind: "agent", title: "New", agent_ids: [p.writer], project_id: p.project });
  await assert.rejects(h.call("projects.hats_apply", yes), /changed since the preview/);
  h.store.threads.remove([other.id]);
  const first = await h.call("projects.hats_apply", yes);
  assert.deepEqual(await h.call("projects.hats_apply", yes), first);
  await assert.rejects(h.call("projects.hats_apply", { ...yes, id: randomUUID() }), /already works with one agent/);
  await h.call("projects.hats_restore", { project: p.project });
  await assert.rejects(h.call("projects.hats_apply", yes), /undone since/);
});

for (const [step, fail] of [
  ["switch", "BEFORE UPDATE ON memories"],
  ["undo", "BEFORE UPDATE OF hats ON projects WHEN NEW.hats IS NULL"],
] as const)
  test(`a ${step} cut half way leaves nothing half done and runs whole when asked again`, async () => {
    if (step === "undo") await h.apply(p.project);
    const was = rows();
    const go = () => (step === "switch" ? h.apply(p.project) : h.call("projects.hats_restore", { project: p.project }));
    h.db.exec(`CREATE TRIGGER cut ${fail} BEGIN SELECT RAISE(ABORT, 'cut'); END`);
    try {
      await assert.rejects(go());
      assert.deepEqual(rows(), was);
      assert.equal(h.store.projectHats.on(p.project), step === "undo");
    } finally {
      h.db.exec("DROP TRIGGER cut");
    }
    assert.equal((await go()).state, step === "switch" ? "on" : "restored");
  });

test("work under way holds the switch, and holds the undo", async () => {
  const run = h.store.runs.create({
    thread_id: p.chat.id,
    agent_id: p.writer,
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Go" },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  const seen = await h.call("projects.hats_preview", { project: p.project });
  assert.deepEqual(seen.blockers, [{ code: "active_work", names: ["Writer"] }]);
  await assert.rejects(
    h.call("projects.hats_apply", { project: p.project, id: seen.id, revision: seen.revision }),
    /not possible yet/,
  );
  h.store.runs.setState(run, "completed");
  await h.apply(p.project);
  const later = h.store.runs.create({
    thread_id: p.chat.id,
    agent_id: SUPER_AGENT_ID,
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Go" },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  await assert.rejects(h.call("projects.hats_restore", { project: p.project }), /still going on/);
  h.store.runs.setState(later, "completed");
  await h.call("projects.hats_restore", { project: p.project });
});

test("an agent that answers people outside is not a hat until the owner picks who answers them", async () => {
  h.store.settings.write("channels", [
    {
      id: "tg",
      type: "telegram",
      label: "Acme support",
      agent_id: "superagent",
      contacts_agent_id: p.writer,
      strangers: "pair",
      concurrency: "steer",
      owner_thread: "home",
      enabled: false,
    },
  ]);
  try {
    const seen = await h.call("projects.hats_preview", { project: p.project });
    assert.deepEqual(seen.blockers, [{ code: "answers_channel", names: ["Acme support"] }]);
    await assert.rejects(
      h.call("projects.hats_apply", { project: p.project, id: seen.id, revision: seen.revision }),
      /Acme support/,
    );
  } finally {
    h.store.settings.write("channels", []);
  }
});

test("reading the project's files again keeps its hats, adds a new one, and drops one whose file is gone", async () => {
  await h.apply(p.project);
  const dir = path.join(p.root, APX_DIR, "agents");
  fs.writeFileSync(path.join(dir, "designer.md"), "---\nname: Designer\nrole: Draws\n---\n\nDraw it.\n");
  fs.rmSync(path.join(dir, "reviewer.md"));
  await h.call("projects.register", { path: p.root });
  assert.ok(!h.store.agents.list().some((a) => a.project_id === p.project));
  assert.deepEqual(
    (await h.call("projects.hats", { project: p.project })).hats.map((x) => x.slug),
    ["designer", "writer"],
  );
  await h.call("projects.hats_restore", { project: p.project });
  assert.deepEqual(
    h.store.agents
      .list()
      .filter((a) => a.project_id === p.project)
      .map((a) => a.slug)
      .sort(),
    ["designer", "writer"],
  );
});

test("another project is not touched", async () => {
  const other = await build();
  const own = () => {
    const all = rows();
    const mine = (r: Record<string, unknown>) =>
      r.project_id === other.project || r.id === other.project || String(r.agent_ids ?? "").includes(other.writer);
    return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.filter(mine)]));
  };
  const was = own();
  assert.ok(Object.values(was).every((v) => v.length > 0));
  await h.apply(p.project);
  assert.deepEqual(own(), was);
  assert.deepEqual(await h.call("projects.hats", { project: other.project }), { on: false, hats: [] });
});

test("a move of an agent into a project with hats is refused", async () => {
  const other = await build();
  await h.apply(p.project);
  fs.renameSync(
    path.join(other.root, APX_DIR, "agents", "writer.md"),
    path.join(other.root, APX_DIR, "agents", "author.md"),
  );
  await h.call("projects.register", { path: other.root });
  const author = h.store.agents.list().find((a) => a.project_id === other.project && a.slug === "author")?.id ?? "";
  const seen = await h.call("agents.migration_preview", { agent: author, destination: p.project });
  assert.ok(seen.blockers.includes("hats_project"));
});

test("only the owner reads, switches or undoes it", async () => {
  const run = h.store.runs.create({
    thread_id: p.chat.id,
    agent_id: p.writer,
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Go" },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  const agent = { id: p.writer, run_id: run.id, thread_id: p.chat.id };
  const client = { id: "app", name: "Acme app", scopes: ["chat"] };
  const channel = { id: "tg", conversation: "1", person_id: "p1", name: "Ana", role: "contact" };
  const callers = [{ actor: "agent", agent }, { actor: "human", agent }, { client }, { channel }];
  for (const [method, params] of [
    ["projects.hats", { project: p.project }],
    ["projects.hats_preview", { project: p.project }],
    ["projects.hats_apply", { project: p.project, id: randomUUID(), revision: "x" }],
    ["projects.hats_restore", { project: p.project }],
    ["threads.hat", { thread: p.chat.id, hat: null }],
  ] as const)
    for (const ctx of callers)
      await assert.rejects(h.callAs(method, params, ctx as never), /unauthorized/i, `${method} ${Object.keys(ctx)}`);
  h.store.runs.setState(run, "completed");
  assert.equal(h.store.projectHats.receipt(p.project), undefined);
});
