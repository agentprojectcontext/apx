import assert from "node:assert/strict";
import { test } from "node:test";
import { baseFace, hatsOf, offersHats, runBlob } from "./hat-place.ts";

test("a specialty borrowed Home's worker, not its identity", () => {
  const worker = { id: "custom-home", kind: "secretary", blob: "onyx" };
  const chat = { kind: "routine", agent_ids: [worker.id] };
  const specialty = { id: "markets", is_hat: true };
  assert.equal(runBlob(chat, worker, specialty), "base-robot");
  assert.equal(runBlob(chat, worker, { id: "off", look: { shape: "cap" } }), "base-robot");
  assert.equal(runBlob(chat, worker, worker), "onyx");
  assert.equal(runBlob({ ...chat, kind: "loose" }, worker, specialty), "onyx");
  assert.equal(runBlob({ ...chat, project_id: "p" }, worker, specialty), "onyx");
  assert.equal(runBlob(chat, { ...worker, kind: "agent" }, specialty), "onyx");
  assert.equal(baseFace({ ...specialty, blob: "onyx" }), false);
  assert.equal(baseFace({ ...specialty, project_id: "p" }), false);
  assert.equal(baseFace({ id: "person" }), false);
  assert.equal(baseFace(undefined), false);
});

const chat = { id: "t", kind: "agent", agent_ids: ["nilo"], project_id: "acme" };
const projects = [{ id: "acme", hats: "nilo" }, { id: "northwind" }];

test("hats are offered in the owner's chats with a project wearer or any agent of the base project", () => {
  const nilo = { id: "nilo", project_id: "acme" };
  assert.equal(offersHats(chat, projects, nilo), true);
  // Told by having no project: neither the id an installation made its super-agent with nor being it counts.
  const roby = { id: "roby" };
  const home = { ...chat, kind: "home", agent_ids: ["roby"], project_id: undefined };
  for (const kind of ["home", "agent", "loose", "routine", "task"])
    assert.equal(offersHats({ ...home, kind }, projects, roby), true, kind);
  assert.equal(offersHats({ ...home, kind: "loose", agent_ids: ["vera"] }, projects, { id: "vera" }), true);
  assert.equal(offersHats(home, projects, { ...roby, is_hat: true }), false);
  assert.equal(offersHats(home, projects, undefined), false);
  assert.equal(offersHats({ ...home, agent_ids: ["roby", "nilo"] }, projects, roby), false);
  assert.equal(offersHats({ ...home, channel: { id: "c" } }, projects, roby), false);
  assert.equal(offersHats({ ...home, no_hats: true }, projects, roby), false);
  assert.equal(offersHats({ ...home, project_id: "acme" }, projects, roby), false);
  for (const other of [
    { ...chat, project_id: "northwind" },
    { ...chat, project_id: undefined },
    { ...chat, agent_ids: ["roby"] },
    { ...chat, kind: "group" },
    { ...chat, engine: "outside" },
    { ...chat, worker: "Helper" },
    { ...chat, channel: { id: "c" } },
    { ...chat, owner_writes: false },
    { ...chat, no_hats: true },
  ])
    assert.equal(offersHats(other, projects, nilo), false, JSON.stringify(other));
});

test("a project's hats leave out its archived agents and other projects' hats", () => {
  const look = { shape: "cap", color: "red" };
  const former = [
    { id: "a", project_id: "acme", look, is_hat: true },
    { id: "b", project_id: "acme", look },
    { id: "c", project_id: "northwind", look, is_hat: true },
    { id: "global", look, is_hat: true },
    { id: "off", look },
  ];
  assert.deepEqual(
    hatsOf(former, "acme").map((h) => h.id),
    ["a"],
  );
  assert.deepEqual(
    hatsOf(former, undefined).map((h) => h.id),
    ["global"],
  );
});
