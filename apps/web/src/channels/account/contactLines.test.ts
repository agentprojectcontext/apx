import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelBlock, Person } from "@apx/protocol";
import { contactLines } from "./contactLines.ts";

const person = (id: string, ...addresses: string[]) =>
  ({
    id,
    name: id,
    role: "contact",
    perms: {},
    addresses: addresses.map((external_id) => ({ id: external_id, channel: "ch", external_id })),
  }) as unknown as Person;
const block = (id: string, address: string) => ({ id, address, dropped: 0 }) as unknown as ChannelBlock;
const lines = (persons: Person[], blocks: ChannelBlock[], covers: Record<string, string>, email = false) =>
  contactLines({ channel: "ch", email, persons, seen: [], blocked: { blocks, covers }, threads: [] }).map((l) => [
    l.name,
    l.state,
    l.lifts,
  ]);

test("a number blocked by hand is the contact with that number, on one line", () => {
  const ana = person("Ana", "5491100000001@s.whatsapp.net");
  assert.deepEqual(lines([ana], [block("b1", "+5491100000001")], { "5491100000001@s.whatsapp.net": "b1" }), [
    ["Ana", "blocked", ["b1"]],
  ]);
});

test("with one of two addresses blocked they are still answered, and the blocked one is a line of its own", () => {
  const ana = person("Ana", "1", "2");
  assert.deepEqual(lines([ana], [block("b1", "1")], { "1": "b1" }), [
    ["Ana", "answered", []],
    ["1", "blocked", ["b1"]],
  ]);
});

test("someone under a whole domain's block cannot be let in from their own line", () => {
  const erin = person("Erin", "erin@acme.example");
  assert.deepEqual(lines([erin], [block("b1", "@acme.example")], { "erin@acme.example": "b1" }, true), [
    ["@acme.example", "blocked", ["b1"]],
    ["Erin", "blocked", []],
  ]);
});
