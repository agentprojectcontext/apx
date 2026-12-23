// Where one agent with hats meets the blocked list, the accounts that answer only their owner and the tasks that are
// stopped, deleted and brought back (DECISIONS.md#d-322, #d-323, #d-324, #d-326).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { APX_DIR } from "../apc/folder.ts";
import { fakeTelegram } from "../channels/fake-telegram.test-support.ts";
import { telegramAdapter } from "../channels/telegram.ts";
import { waitFor } from "../testkit/platform.ts";
import { hatsProject, TEAM } from "./hats.test-support.ts";

const TOKEN = "123456:TEST-crossings";
let h: Awaited<ReturnType<typeof hatsProject>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
let next = 8300;

const account = (more: object = {}) =>
  h.call("channels.set", {
    id: "tg",
    token: TOKEN,
    channel: { type: "telegram", agent_id: "superagent", strangers: "answer", concurrency: "queue", ...more },
  });
/** A project of its own with a lead, a writer and a reviewer. */
async function project(name: string) {
  const { root, project: id } = await h.register(name, TEAM);
  const of = (slug: string) =>
    h.store.agents.list().find((a) => a.project_id === id && a.slug === slug)?.id ?? assert.fail(slug);
  return { root, id, lead: of("lead"), writer: of("writer") };
}
/** Someone the super-agent answers until the owner gives them an agent. */
async function contact(name: string) {
  const id = next++;
  tg.message({ id, name, username: name.toLowerCase() }, "hello");
  await waitFor(() => tg.messagesTo(id).length === 1, `${name} answered`);
  const person = h.store.persons.byAddress("tg", String(id))?.id ?? assert.fail(name);
  const chat = h.store.threads.byConversation("tg", String(id))?.id ?? assert.fail(name);
  await h.env.settle(chat);
  return {
    person,
    chat,
    write: (text: string) => tg.message({ id, name, username: name.toLowerCase() }, text),
    answers: () => tg.messagesTo(id).length,
    answeredBy: () => h.store.runs.list(chat, 1)[0]?.agent_id,
    set: (more: object) => h.call("contacts.set", { id: person, name, ...more }),
  };
}
const hatWorn = (words: string) =>
  h.llm.calls.some((c) => {
    const last = JSON.stringify(c.messages.at(-1));
    return last.includes(words) && last.includes("<hat name=");
  });

before(async () => {
  tg = await fakeTelegram(TOKEN);
  h = await hatsProject({ channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) } });
  await account();
  await waitFor(async () => (await h.call("channels.list", {})).channels[0]?.status === "running", "running");
});
after(async () => {
  await h.close();
  await tg.close();
});

test("a blocked contact's agent is no hat until the owner picks who answers them, and that one does once let in", async () => {
  const p = await project("Acme shop");
  const ana = await contact("Ana");
  await ana.set({ agent_id: p.writer });
  await ana.set({ role: "blocked" });
  const seen = await h.call("projects.hats_preview", { project: p.id });
  assert.deepEqual(seen.blockers, [{ code: "answers_channel", names: ["Ana"] }]);
  await ana.set({ agent_id: p.lead });
  await h.apply(p.id);
  ana.write("anybody there while blocked?");
  // Read, and thrown away, before they are let in: a message still at Telegram by then would be answered.
  await waitFor(() => h.store.channelBlocks.list().some((b) => b.dropped > 0), "what they sent while blocked is gone");
  await account({ owner_only: true });
  await ana.set({ role: "contact" });
  const sent = ana.answers();
  ana.write("let in again");
  await waitFor(() => ana.answers() === sent + 1, "their own agent answers, though the account serves only the owner");
  assert.equal(ana.answeredBy(), p.lead);
  assert.equal(hatWorn("let in again"), false, "with no hat on");
  assert.equal(JSON.stringify(h.llm.calls).includes("while blocked"), false);
  await account({ owner_only: false });
});

test("one whose agent has its file gone still answers, so the owner picks who does before the switch", async () => {
  const p = await project("Acme market");
  const file = path.join(p.root, APX_DIR, "agents", "writer.md");
  const bea = await contact("Bea");
  const answered = async (words: string) => {
    const sent = bea.answers();
    bea.write(words);
    await waitFor(() => bea.answers() === sent + 1, words);
    return bea.answeredBy();
  };
  await bea.set({ agent_id: p.writer });
  fs.rmSync(file);
  await h.call("projects.register", { path: p.root });
  assert.equal(await answered("with its file gone"), p.writer);
  const seen = await h.call("projects.hats_preview", { project: p.id });
  assert.deepEqual(seen.blockers, [{ code: "answers_channel", names: ["Bea"] }]);
  await assert.rejects(h.apply(p.id), /not possible yet: answers_channel/);
  assert.equal(await answered("held, and nobody else took over"), p.writer);
  await bea.set({ agent_id: p.lead });
  await h.apply(p.id);
  assert.equal(await answered("after the switch"), p.lead);
  fs.writeFileSync(file, TEAM.writer);
  await h.call("projects.register", { path: p.root });
  assert.equal(h.store.agents.isHat(p.writer), true);
  assert.equal(await answered("with its file back, as a hat"), p.lead);
});

test("a turn a stopped task keeps holds the switch and its undo by the task's name, until it goes on or is deleted", async () => {
  const p = await project("Acme wiki");
  const make = async (title: string) => {
    const t = await h.call("tasks.create", { title, description: "A page", assignee: p.writer, project: p.id });
    const session = h.store.threads.byTask(t.id).at(-1)?.id ?? assert.fail("no session");
    await h.env.settle(session);
    /** A command of its agent's ends while it is stopped. */
    const keep = async (agent_id: string) => {
      await h.call("tasks.pause", { task: t.id, paused: true });
      const origin = { kind: "job", job_id: "job_1" } as Parameters<typeof h.env.core.engine.admit>[0]["origin"];
      const run = h.env.core.engine.admit({
        thread_id: session,
        agent_id,
        trigger: "system",
        origin,
        text: "It ended",
      });
      assert.equal(run.state, "queued");
      return run.id;
    };
    return { id: t.id, session, keep };
  };
  const blockers = async () => (await h.call("projects.hats_preview", { project: p.id })).blockers;
  const index = await make("Index of the wiki");
  const run = await index.keep(p.writer);
  assert.deepEqual(await blockers(), [{ code: "kept_work", names: ["Index of the wiki"] }]);
  await assert.rejects(h.apply(p.id), /not possible yet: kept_work/);
  assert.equal(h.store.runs.get(run)?.agent_id, p.writer, "it stays its agent's");
  await h.call("tasks.pause", { task: index.id, paused: false });
  await h.env.settle(index.session);
  assert.deepEqual(await blockers(), []);
  const cover = await make("Cover");
  await cover.keep(p.writer);
  await h.call("tasks.delete", { task: cover.id });
  assert.deepEqual(await blockers(), []);

  await h.apply(p.id);
  await index.keep(p.lead);
  await assert.rejects(
    h.call("projects.hats_restore", { project: p.id }),
    (e: { message: string; detail?: unknown }) => {
      assert.match(e.message, /let them go on or delete them.*Index of the wiki/);
      assert.deepEqual(e.detail, { reason: "kept_work", names: ["Index of the wiki"] });
      return true;
    },
  );
  await h.call("tasks.pause", { task: index.id, paused: false });
  await h.env.settle(index.session);
  await h.call("projects.hats_restore", { project: p.id });
});

test("a task with a hat is stopped, deleted and brought back with the same agent, hat and stop", async () => {
  const p = await project("Acme blog");
  await h.apply(p.id);
  const task = await h.call("tasks.create", {
    title: "Post",
    description: "A page",
    assignee: p.writer,
    project: p.id,
  });
  const session = h.store.threads.byTask(task.id).at(-1)?.id ?? assert.fail("no session");
  await h.env.settle(session);
  await h.call("tasks.pause", { task: task.id, paused: true });
  await h.call("tasks.delete", { task: task.id });
  const runs = h.store.runs.list(session, 50).length;
  const back = await h.call("tasks.restore", { task: task.id });
  assert.deepEqual([back.assignee, back.hat, back.view], [p.lead, p.writer, "paused"]);
  assert.equal(h.store.runs.list(session, 50).length, runs, "bringing it back starts nothing");
  await h.call("tasks.pause", { task: task.id, paused: false });
  await waitFor(() => h.store.runs.list(session, 50).length > runs, "it goes on");
  await h.env.settle(session);
  assert.equal(h.store.runs.list(session, 1)[0]?.agent_id, p.lead);
  assert.equal(h.store.threads.context(session).hat, p.writer);
});

test("undoing the switch reaches the tasks deleted meanwhile, whenever they are brought back", async () => {
  const p = await project("Acme docs");
  const make = async (title: string, assignee: string) => {
    const t = await h.call("tasks.create", { title, description: "A page", assignee, project: p.id });
    const session = h.store.threads.byTask(t.id).at(-1)?.id ?? assert.fail("no session");
    await h.env.settle(session);
    return { id: t.id, session };
  };
  const old = await make("Before", p.writer);
  const gone = await make("Gone for good", p.writer);
  await h.apply(p.id);
  const made = await make("Meanwhile", p.writer);
  for (const t of [old, gone, made]) await h.call("tasks.delete", { task: t.id });
  h.store.tasks.remove(gone.id);
  await h.call("projects.hats_restore", { project: p.id });
  const first = await h.call("tasks.restore", { task: old.id });
  assert.deepEqual([first.assignee, first.hat], [p.writer, undefined]);
  assert.deepEqual(h.store.threads.get(old.session)?.agent_ids, [p.writer]);
  assert.ok(!h.store.threads.get(old.session)?.archived, "its conversation is out of the archive");
  const second = await h.call("tasks.restore", { task: made.id });
  assert.deepEqual([second.assignee, second.hat], [p.lead, undefined]);
  assert.equal(h.store.threads.context(made.session).hat, undefined);
});

test("a task deleted before the switch comes back with whoever its project has by then, hats on or undone", async () => {
  const p = await project("Acme store");
  const make = async (title: string) => {
    const t = await h.call("tasks.create", { title, description: "A page", assignee: p.writer, project: p.id });
    const session = h.store.threads.byTask(t.id).at(-1)?.id ?? assert.fail("no session");
    await h.env.settle(session);
    await h.call("tasks.delete", { task: t.id });
    return { id: t.id, session };
  };
  const during = await make("Back while on");
  const after = await make("Back once undone");
  await h.apply(p.id);
  const worn = await h.call("tasks.restore", { task: during.id });
  assert.deepEqual([worn.assignee, worn.hat], [p.lead, p.writer]);
  await h.call("projects.hats_restore", { project: p.id });
  const back = await h.call("tasks.restore", { task: after.id });
  assert.deepEqual([back.assignee, back.hat], [p.writer, undefined]);
  assert.deepEqual(h.store.threads.get(after.session)?.agent_ids, [p.writer]);
  assert.equal(h.store.threads.context(after.session).hat, undefined);
  assert.deepEqual([h.store.tasks.get(during.id)?.assignee, h.store.tasks.get(during.id)?.hat], [p.writer, undefined]);
});

test("a deleted task with someone blocked comes back to every app without waiting for the owner", async () => {
  const eve = await h.call("contacts.set", { name: "Eve", role: "contact" });
  const task = await h.call("tasks.create", { title: "Answer Eve", person: eve.id });
  await h.call("tasks.update", { task: task.id, awaits_owner: true });
  await h.call("tasks.delete", { task: task.id });
  await h.call("contacts.set", { id: eve.id, name: "Eve", role: "blocked" });
  const told: unknown[] = [];
  const off = h.env.core.bus.on((e) => {
    if (e.type === "task.updated" && e.task.id === task.id) told.push([e.task.awaits_owner, e.task.view]);
  });
  const back = await h.call("tasks.restore", { task: task.id });
  off();
  assert.equal(back.awaits_owner, false);
  assert.ok(told.length);
  for (const t of told) assert.deepEqual(t, [false, back.view], "what the apps hear is what they read");
  await h.call("contacts.set", { id: eve.id, name: "Eve", role: "contact" });
  await h.call("tasks.pause", { task: task.id, paused: false });
  assert.equal((await h.call("tasks.get", { task: task.id })).task.view, "waiting", "it waits again, once let in");
});
