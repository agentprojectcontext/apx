import assert from "node:assert/strict";
import { test } from "node:test";
import { projectHats, threadHat } from "./project-hats.ts";
import { printed, recordingClient } from "./testing.ts";

const id = "2bd15883-b63d-4e7c-9fd0-d80fb5736f0e";
const hat = { id: "acme-reviewer", name: "Reviewer", slug: "reviewer", role: "Checks" };
const preview = {
  id,
  project: "p_acme",
  project_name: "Acme",
  agent: { id: "acme-lead", name: "Rosa" },
  agents: [
    { id: "acme-lead", name: "Rosa" },
    { id: hat.id, name: "Reviewer" },
  ],
  limits: [{ hat: hat.id, lost: ["reads", "tools"] }],
  hats: [hat],
  notes: 3,
  notes_apart: 1,
  tasks: 2,
  chats: 4,
  chats_read_only: 1,
  routines: [{ id: "r1", name: "Weekly review", hat: hat.id, asks_more: true, keeps: "plan" }],
  blockers: [],
  revision: "rev",
};

test("it previews by default and prints the exact command that applies what was read", async () => {
  const { client, calls } = recordingClient({
    "projects.hats": { on: false, hats: [] },
    "projects.hats_preview": preview,
  });
  const out = await printed(() => projectHats(client, ["p_acme"]));
  assert.match(out, /Rosa would work alone there/);
  assert.match(out, /To keep another one instead[^\n]*\n {2}acme-reviewer {2}Reviewer/);
  assert.match(out, /- Reviewer: it only read, its tool list/);
  assert.match(out, /keep their stricter mode: Weekly review \(plan\)/);
  assert.match(out, /now ask more: Weekly review/);
  assert.match(out, new RegExp(`hats p_acme --apply --agent acme-lead --id ${id} --revision rev`));
  assert.deepEqual(
    calls.map(([m]) => m),
    ["projects.hats", "projects.hats_preview"],
  );
});

test("the owner can ask for the preview with another agent staying", async () => {
  const { client, calls } = recordingClient({
    "projects.hats": { on: false, hats: [] },
    "projects.hats_preview": preview,
  });
  await printed(() => projectHats(client, ["p_acme"], { agent: hat.id }));
  assert.deepEqual(calls.at(-1), ["projects.hats_preview", { project: "p_acme", agent: hat.id }]);
});

test("a blocked project says why and offers no command", async () => {
  const { client } = recordingClient({
    "projects.hats": { on: false, hats: [] },
    "projects.hats_preview": { ...preview, blockers: [{ code: "agent_move", names: ["Writer"] }] },
  });
  const out = await printed(() => projectHats(client, ["p_acme"]));
  assert.match(out, /an agent is being moved[^\n]*: Writer/);
  assert.doesNotMatch(out, /--apply/);
});

test("applying takes the reviewed id and revision, and undo is its own command", async () => {
  const receipt = { id, project: "p_acme", state: "on", at: "2026-01-01", hats: 1, notes: 3, tasks: 2, chats: 4 };
  const { client, calls } = recordingClient({
    "projects.hats_apply": receipt,
    "projects.hats_restore": { ...receipt, state: "restored", kept: 1 },
  });
  for (const o of [{ apply: true }, { apply: true, id, revision: "rev" }, { id, revision: "rev" }])
    await assert.rejects(projectHats(client, ["p_acme"], o), /usage:/);
  await assert.rejects(projectHats(client, ["undo"]), /usage:/);
  assert.equal(calls.length, 0);
  await printed(() => projectHats(client, ["p_acme"], { apply: true, agent: "acme-lead", id, revision: "rev" }));
  assert.match(
    await printed(() => projectHats(client, ["undo", "p_acme"])),
    /1 agent is back · 1 change made since stays/,
  );
  assert.deepEqual(calls, [
    ["projects.hats_apply", { project: "p_acme", agent: "acme-lead", id, revision: "rev" }],
    ["projects.hats_restore", { project: "p_acme" }],
  ]);
});

test("a chat's hat goes on by name and comes off with off", async () => {
  const { client, calls } = recordingClient({ "threads.hat": { hat: { id: hat.id, name: "Reviewer" } } });
  assert.equal(await printed(() => threadHat(client, ["th_1", "reviewer"])), "Hat on: Reviewer");
  await printed(() => threadHat(client, ["th_1", "off"]));
  await assert.rejects(threadHat(client, ["th_1"]), /usage:/);
  assert.deepEqual(calls, [
    ["threads.hat", { thread: "th_1", hat: "reviewer" }],
    ["threads.hat", { thread: "th_1", hat: null }],
  ]);
});

test("every project at once: who would stay, the start with that list, and how it is going", async () => {
  const projects = { projects: [{ id: "p_acme", name: "Acme" }] };
  const agent = { id: "acme-lead", name: "Lead" };
  const row = { project: "p_acme", agent: agent.id, id };
  const going = { id, state: "going", at: "2026-01-01", backup: "copy.db" };
  const seen = { projects: [{ ...preview, agent }] };
  const list = recordingClient({ "projects.list": projects, "projects.hats_all": seen });
  assert.match(await printed(() => projectHats(list.client, [], { all: true })), /Lead stays[\s\S]*--all --apply/);
  const start = recordingClient({
    "projects.list": projects,
    "projects.hats_all": seen,
    "projects.hats_start": { ...going, state: "copying", projects: [{ ...row, state: "waiting" }] },
  });
  assert.match(await printed(() => projectHats(start.client, [], { all: true, apply: true })), /a copy of your data/);
  assert.deepEqual((start.calls.at(-1) as [string, { projects: unknown }])[1].projects, [
    { project: "p_acme", agent: agent.id },
  ]);
  const waits = [{ code: "active_work", names: ["Writer"] }];
  const now = recordingClient({
    "projects.list": projects,
    "projects.hats_all": { projects: [], switch: { ...going, projects: [{ ...row, state: "waiting", waits }] } },
  });
  // Asked to start while it goes on, it only says how it is going.
  for (const apply of [false, true])
    assert.match(
      await printed(() => projectHats(now.client, [], { all: true, apply })),
      /Going on by itself[\s\S]*Acme: waiting \(work is going on there[^\n]*: Writer\)/,
    );
  assert.ok(now.calls.every(([method]) => method !== "projects.hats_start"));
  await assert.rejects(projectHats(now.client, ["p_acme"], { all: true }), /usage:/);
});
