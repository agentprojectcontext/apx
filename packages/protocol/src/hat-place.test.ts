import assert from "node:assert/strict";
import { test } from "node:test";
import { hatsOf, offersHats } from "./hat-place.ts";

const chat = { id: "t", kind: "agent", agent_ids: ["nilo"], project_id: "acme" };
const projects = [{ id: "acme", hats: "nilo" }, { id: "northwind" }];

test("hats are offered only in the owner's own chats with the one agent of a project", () => {
  assert.equal(offersHats(chat, projects), true);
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
    assert.equal(offersHats(other, projects), false, JSON.stringify(other));
});

test("a project's hats leave out its archived agents and other projects' hats", () => {
  const look = { shape: "cap", color: "red" };
  const former = [
    { id: "a", project_id: "acme", look, is_hat: true },
    { id: "b", project_id: "acme", look },
    { id: "c", project_id: "northwind", look, is_hat: true },
  ];
  assert.deepEqual(
    hatsOf(former, "acme").map((h) => h.id),
    ["a"],
  );
  assert.deepEqual(hatsOf(former, undefined), []);
});
