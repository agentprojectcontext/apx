import assert from "node:assert/strict";
import { test } from "node:test";
import { type MapAgent, type MapChannel, type Placed, placeAgents, tiedTo } from "./agentsMap.ts";

const overlap = (list: readonly Placed[]) =>
  list.some((a, i) => list.some((b, j) => i < j && a.y < b.y + b.h && b.y < a.y + a.h));

test("a full office stays readable: nothing covers anything, and each project is beside its agents", () => {
  const projects = Array.from({ length: 15 }, (_, i) => `p${i}`);
  const agents: MapAgent[] = [
    { id: "home", kind: "super" },
    ...Array.from({ length: 25 }, (_, i): MapAgent => ({ id: `a${i}`, kind: "project", project: `p${i % 15}` })),
    ...Array.from({ length: 4 }, (_, i): MapAgent => ({ id: `s${i}`, kind: "channel" })),
  ];
  const channels: MapChannel[] = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, agent: `s${i % 3}` }));
  const map = placeAgents(agents, projects, channels);
  assert.equal(map.agents.length, 30);
  assert.equal(map.projects.length, 15);
  assert.equal(map.channels.length, 10);
  for (const list of [map.agents, map.projects, map.channels]) assert.equal(overlap(list), false);
  assert.equal(map.agents[0]?.id, "home");
  for (const p of map.projects) {
    const own = map.agents.filter((a) => tiedTo(map.ties, p.id).has(a.id));
    assert.ok(own.length);
    const middle = p.y + p.h / 2;
    assert.ok(middle > Math.min(...own.map((a) => a.y)) && middle < Math.max(...own.map((a) => a.y + a.h)));
  }
  const lowest = Math.max(...[...map.agents, ...map.channels].map((n) => n.y + n.h));
  assert.ok(map.height >= lowest);
});

test("an account sits beside who answers people on it and one nobody answers on still shows", () => {
  const map = placeAgents(
    [
      { id: "home", kind: "super" },
      { id: "door", kind: "channel" },
    ],
    [],
    [
      { id: "wa", agent: "door" },
      { id: "lost", agent: "gone" },
    ],
  );
  assert.deepEqual([...tiedTo(map.ties, "wa")].sort(), ["door", "wa"]);
  const at = (id: string) => [...map.agents, ...map.channels].find((n) => n.id === id) as Placed;
  assert.ok(Math.abs(at("wa").y + at("wa").h / 2 - (at("door").y + at("door").h / 2)) < 1);
  assert.deepEqual([...tiedTo(map.ties, "lost")], ["lost"]);
});

test("a project with no agent of its own is left out, and an agent whose project is gone still shows", () => {
  const map = placeAgents([{ id: "a", kind: "free", project: "old" }], ["empty"], []);
  assert.deepEqual(map.projects, []);
  assert.equal(map.agents[0]?.id, "a");
});
