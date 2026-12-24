import assert from "node:assert/strict";
import { test } from "node:test";
import type { Person } from "@apx/protocol";
import { everyDay, sharedMode, simpleNotes } from "./simpleNotes.ts";

const person = (id: string, fields: Partial<Person> = {}): Person =>
  ({
    id,
    name: id,
    role: "contact",
    addresses: [{ channel: "acme", external_id: id }],
    perms: {},
    muted: false,
    supervised: false,
    ...fields,
  }) as unknown as Person;
const account = { id: "acme", agent_id: "superagent", contacts_agent_id: "serving-1" };

test("the short settings say nothing when nothing contradicts them", () => {
  assert.deepEqual(simpleNotes(account, [person("ana")], 0, "superagent"), []);
});

test("who waits, who is answered in another way and another agent for the owner are told, with where each is", () => {
  const people = [
    person("ana", { unreviewed: true, muted: true }),
    person("bruno", { agent_id: "other" }),
    person("carla", { muted: true }),
    person("elsewhere", { muted: true, addresses: [{ channel: "northwind", external_id: "1" }] as never }),
  ];
  assert.deepEqual(simpleNotes({ ...account, agent_id: "lead" }, people, 0, "superagent"), [
    { kind: "waiting", count: 1, pane: "contacts" },
    { kind: "own", count: 2, pane: "contacts" },
    { kind: "boss", agent: "lead", pane: "behavior" },
  ]);
  assert.deepEqual(simpleNotes(account, people.slice(0, 1), 2, "superagent"), [
    { kind: "waiting", count: 3, pane: "approvals" },
  ]);
});

test("a schedule and the places are summed up only when one line tells the truth", () => {
  assert.equal(everyDay({ days: [0, 1, 2, 3, 4, 5, 6], from: "09:00", to: "18:00" } as never), true);
  assert.equal(everyDay({ days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" } as never), false);
  assert.equal(sharedMode([{ mode: "mention" }, { mode: "mention" }]), "mention");
  assert.equal(sharedMode([{ mode: "mention" }, { mode: "read" }]), undefined);
});
