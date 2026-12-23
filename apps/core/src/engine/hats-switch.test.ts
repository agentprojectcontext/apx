// All the owner's projects switched to one agent each: a copy first, one at a time, and on where it was after a stop
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { waitFor } from "../testkit/platform.ts";
import { hatsProject, TEAM } from "./hats.test-support.ts";
import { createAllHats } from "./hats-switch.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
beforeEach(async () => {
  h = await hatsProject();
});
afterEach(() => h.close());

const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
const hats = (project: string) => h.store.projects.get(project)?.hats;
const lead = (project: string) =>
  h.store.agents.list().find((a) => a.project_id === project && a.slug === "lead")?.id ?? assert.fail("no lead");
const read = () => h.call("projects.hats_all", {});
const ended = () => waitFor(() => h.store.hatsSwitch.read()?.state === "done", "the switch to end");
const start = (projects: string[], id = randomUUID()) =>
  h.call("projects.hats_start", { id, projects: projects.map((project) => ({ project, agent: lead(project) })) });
/** Work under way in a project, until it is ended. */
function busy(project: string) {
  const thread = h.store.threads.create({
    kind: "loose",
    title: "Busy",
    agent_ids: [lead(project).replace("lead", "writer")],
    project_id: project,
  });
  const run = h.store.runs.create({
    thread_id: thread.id,
    agent_id: thread.agent_ids[0] ?? "",
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Go" },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  return () => h.store.runs.setState(run, "completed");
}

test("it shows every project it would switch, and copies the store before the first one", async () => {
  const shop = await h.register("Shop", TEAM);
  const alone = await h.register("Alone", { lead: TEAM.lead });
  const seen = await read();
  assert.deepEqual(new Set(seen.projects.map((p) => p.project)), new Set([h.project, shop.project]));
  assert.ok(seen.projects.every((p) => p.agent?.name === "Rosa"));
  assert.equal(seen.switch, undefined);
  const { backup } = await start([h.project, shop.project]);
  await ended();
  assert.deepEqual([hats(h.project), hats(shop.project), hats(alone.project)], [h.lead, lead(shop.project), undefined]);
  const file = path.join(h.env.home, "backups", backup);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [backup], "no part of it left over");
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare("SELECT count(*) AS n FROM projects WHERE hats IS NOT NULL").get()?.n, 0);
  copy.close();
  assert.deepEqual((await read()).projects, []);
});

test("a project with work under way waits for it and the others go on; one left out stays as it was", async () => {
  const shop = await h.register("Shop", TEAM);
  const wiki = await h.register("Wiki", TEAM);
  const end = busy(shop.project);
  const id = randomUUID();
  await start([shop.project, h.project], id);
  await waitFor(() => Boolean(hats(h.project) && h.store.hatsSwitch.read()?.projects[0]?.waits), "the free one");
  const going = (await read()).switch;
  assert.equal(going?.state, "going");
  assert.deepEqual(
    going?.projects.map((p) => [p.state, p.waits?.[0]?.code]),
    [
      ["waiting", "active_work"],
      ["done", undefined],
    ],
  );
  assert.equal(hats(shop.project), undefined);
  assert.equal((await start([shop.project, h.project], id).catch((e) => e)).id, id, "asked again, it says how it goes");
  await assert.rejects(start([wiki.project]), /already going on/);
  end();
  await ended();
  assert.ok(hats(shop.project));
  assert.equal(hats(wiki.project), undefined);
});

test("cut while copying or between two projects, it goes on where it was", async () => {
  const shop = await h.register("Shop", TEAM);
  const end = busy(shop.project);
  const wired = { store: h.store, bus: h.env.core.bus, home: h.env.home, log };
  let copying = false;
  const cut = createAllHats({
    ...wired,
    copy: (_home, _name, stop) =>
      new Promise((_, reject) => {
        copying = true;
        stop?.addEventListener("abort", () => reject(new Error("cut")));
      }),
  });
  cut.start(
    randomUUID(),
    [h.project, shop.project].map((project) => ({ project, agent: lead(project) })),
  );
  await waitFor(() => copying, "the copy");
  await cut.close();
  assert.equal(h.store.hatsSwitch.read()?.state, "copying");
  assert.equal(hats(h.project), undefined);

  const second = createAllHats(wired);
  await second.check.run();
  await second.close();
  const receipt = h.store.projectHats.receipt(h.project);
  assert.equal(h.store.hatsSwitch.read()?.state, "going");
  assert.ok(receipt);

  end();
  const third = createAllHats(wired);
  await third.check.run();
  await third.close();
  assert.equal(h.store.hatsSwitch.read()?.state, "done");
  assert.ok(hats(shop.project));
  assert.deepEqual(h.store.projectHats.receipt(h.project), receipt, "the one that was done is not done again");
});

test("with no room for the copy, or one that fails, nothing changes and it can be started again", async () => {
  const wired = { store: h.store, bus: h.env.core.bus, home: h.env.home, log };
  const one = [{ project: h.project, agent: h.lead }];
  const full = createAllHats({ ...wired, room: async () => ({ fits: false, needs: 1 }) });
  full.start(randomUUID(), one);
  await waitFor(() => h.store.hatsSwitch.read()?.state === "stopped", "it stops");
  assert.equal(h.store.hatsSwitch.read()?.error, "no_room");
  await full.close();
  const broken = createAllHats({ ...wired, copy: () => Promise.reject(new Error("disk")) });
  broken.start(randomUUID(), one);
  await waitFor(() => h.store.hatsSwitch.read()?.error === "copy_failed", "it stops");
  await broken.close();
  assert.equal(hats(h.project), undefined);
  await start([h.project]);
  await ended();
  assert.equal(hats(h.project), h.lead);
});

test("a project that fails stays whole as it was, and the next ones go on", async () => {
  const shop = await h.register("Shop", TEAM);
  const note = h.store.memories.add({
    scope: "agent",
    project_id: h.project,
    agent_id: h.writer,
    text: "Short titles",
    source: "agent",
  });
  h.db.exec(
    "CREATE TRIGGER broken BEFORE UPDATE OF scope ON memories WHEN NEW.scope = 'project' BEGIN SELECT RAISE(ABORT, 'broken'); END",
  );
  await start([h.project, shop.project]);
  await ended();
  assert.deepEqual(
    h.store.hatsSwitch.read()?.projects.map((p) => p.state),
    ["failed", "done"],
  );
  assert.equal(hats(h.project), undefined);
  assert.equal(h.store.agents.isHat(h.writer), false);
  assert.equal(h.store.memories.get(note.id)?.agent_id, h.writer);
  h.db.exec("DROP TRIGGER broken");
  await start([h.project]);
  await waitFor(() => Boolean(hats(h.project)), "it is started again for that one");
});

test("only the owner starts it, with an agent of each project", async () => {
  const thread = await h.chat();
  const params = { id: randomUUID(), projects: [{ project: h.project, agent: h.lead }] };
  for (const method of ["projects.hats_start", "projects.hats_all"])
    await assert.rejects(
      h.callAs(method, method === "projects.hats_all" ? {} : params, {
        actor: "agent",
        agent: { id: h.lead, thread_id: thread },
      } as never),
    );
  const other = await h.register("Shop", TEAM);
  const wrong = { ...params, projects: [{ project: h.project, agent: lead(other.project) }] };
  await assert.rejects(h.call("projects.hats_start", wrong), /not found/);
  assert.equal(h.store.hatsSwitch.read(), undefined);
});

test("the owner is asked once: not for what they undid, what failed or while it goes on", async () => {
  await h.close();
  h = await hatsProject({ oneAgent: true });
  const shop = await h.register("Shop", TEAM);
  const alone = await h.register("Alone", { lead: TEAM.lead });
  const state = () => h.call("projects.hats_switch", {});
  assert.deepEqual(new Set((await state()).due), new Set([h.project, shop.project]));
  assert.equal(hats(alone.project), undefined, "nothing changes before their yes");
  const end = busy(shop.project);
  const { id } = await start([h.project, shop.project]);
  await waitFor(() => Boolean(h.store.hatsSwitch.read()?.projects[1]?.waits), "one waits");
  assert.deepEqual((await state()).due, []);
  end();
  await ended();
  await waitFor(() => Boolean(hats(alone.project)), "a project with one agent works with one from now on");
  assert.equal((await state()).switch?.seen, undefined);
  await h.call("projects.hats_seen", { id });
  assert.equal((await state()).switch?.seen, true);
  await h.call("projects.hats_restore", { project: shop.project });
  assert.deepEqual((await state()).due, [], "what they undid is not asked again");
  const later = await h.register("Later", TEAM);
  assert.deepEqual((await state()).due, [later.project]);
});

test("a project switched before keeps its hats' chats to read too, and its 30 days start then", async () => {
  await h.close();
  h = await hatsProject({ oneAgent: true });
  const shop = await h.register("Shop", TEAM);
  const talk = await h.chat(h.project, h.writer);
  await h.send(talk, "Shorter titles");
  await h.apply();
  // As the older rules left it: the chat with the one agent, the hat on, and no limit to undo.
  const key = `project-hats:${h.project}`;
  const row = h.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string };
  const { until: _u, ...old } = JSON.parse(row.value);
  const [before, after] = [JSON.stringify([h.writer]), JSON.stringify([h.lead])];
  h.db
    .prepare("UPDATE meta SET value = ? WHERE key = ?")
    .run(JSON.stringify({ ...old, threads: [{ id: talk, before, after }] }), key);
  h.db
    .prepare(
      "UPDATE threads SET agent_ids = ?, context = json_set(json_remove(context, '$.hat_record'), '$.was_with', ?, '$.hat', ?) WHERE id = ?",
    )
    .run(after, h.writer, h.writer, talk);
  assert.equal(h.store.threads.get(talk)?.former, undefined);
  await start([shop.project]);
  await waitFor(() => Boolean(h.store.projectHats.receipt(h.project)?.until), "it is renewed");
  const t = h.store.threads.get(talk);
  assert.deepEqual([t?.former, t?.agent_ids, t?.hat], [true, [h.writer], undefined]);
  await h.call("projects.hats_restore", { project: h.project });
  assert.equal(h.store.threads.get(talk)?.former, undefined);
  assert.equal(h.store.threads.get(talk)?.owner_writes, true);
});

test("after 30 days it can no longer be undone", async () => {
  await h.apply();
  const key = `project-hats:${h.project}`;
  h.db.prepare("UPDATE meta SET value = json_set(value, '$.until', '2026-01-01T00:00:00.000Z') WHERE key = ?").run(key);
  await assert.rejects(h.call("projects.hats_restore", { project: h.project }), /30 days/);
  assert.equal(hats(h.project), h.lead);
});
