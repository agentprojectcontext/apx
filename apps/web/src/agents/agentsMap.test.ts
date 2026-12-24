import assert from "node:assert/strict";
import { test } from "node:test";
import { type AgentsMap, type MapAgent, type MapChannel, type Placed, placeAgents, tiedTo } from "./agentsMap.ts";

const ROOM = { w: 1600, h: 800 };
const covers = (a: Placed, b: Placed) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const overlap = (list: readonly Placed[]) => list.some((a, i) => list.some((b, j) => i < j && covers(a, b)));
const nodes = (map: AgentsMap) => [...map.projects, ...map.agents, ...map.channels];
const at = (map: AgentsMap, id: string) => nodes(map).find((n) => n.id === id) as Placed;
const scale = (map: AgentsMap) => Math.min(1, ROOM.w / map.width, ROOM.h / map.height);

/** `sizes[i]` agents in the project `i`, beside the owner's own agent and some that serve people. */
function office(sizes: readonly number[]) {
  const agents: MapAgent[] = [
    { id: "home", kind: "super" },
    ...sizes.flatMap((n, p) =>
      Array.from({ length: n }, (_, i): MapAgent => ({ id: `a${p}-${i}`, kind: "project", project: `p${p}` })),
    ),
    ...Array.from({ length: 3 }, (_, i): MapAgent => ({ id: `s${i}`, kind: "channel" })),
  ];
  const channels: MapChannel[] = [
    ...Array.from({ length: 4 }, (_, i) => ({ id: `h${i}`, agent: "home" })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, agent: `s${i % 3}` })),
    { id: "own", agent: "a0-0" },
  ];
  return placeAgents(
    agents,
    sizes.map((_, i) => `p${i}`),
    channels,
    ROOM,
  );
}

test("projects are over their agents and those over their channels, and nothing covers anything", () => {
  const map = office([16, 16, 12, 10, 10, 9, 6, 6, 5, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(map.projects.length, 25);
  assert.equal(map.channels.length, 10);
  assert.equal(overlap(nodes(map)), false);
  assert.equal(overlap(map.groups), false);
  for (const tie of map.ties) {
    const [a, b] = [at(map, tie.from), at(map, tie.to)];
    assert.ok(a.y + a.h <= b.y, `${tie.from} is over ${tie.to}`);
  }
  for (const g of map.groups)
    for (const id of g.ids) {
      const n = at(map, id);
      assert.ok(n.x >= g.x && n.y >= g.y && n.x + n.w <= g.x + g.w && n.y + n.h <= g.y + g.h, id);
    }
  assert.equal(map.agents[0]?.id, "home");
  assert.ok(map.width >= Math.max(...map.groups.map((g) => g.x + g.w)));
  assert.ok(map.height >= Math.max(...map.groups.map((g) => g.y + g.h)));
});

test("a full office fits in one screen without becoming specks", () => {
  // Over a hundred agents in 25 projects; then the same office with one agent in each.
  const full = scale(office([16, 16, 12, 10, 10, 9, 6, 6, 5, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1]));
  assert.ok(full > 0.42, `full: ${full}`);
  const one = scale(office(Array.from({ length: 25 }, () => 1)));
  assert.ok(one > 0.7, `one each: ${one}`);
});

test("few of them stand in one row, level with each other", () => {
  const map = office([1, 1]);
  assert.deepEqual([...new Set(map.groups.map((g) => g.y))], [0]);
  assert.equal(new Set(map.projects.map((p) => p.y)).size, 1);
});

test("an account is under who answers people on it and one nobody answers on still shows", () => {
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
    ROOM,
  );
  assert.deepEqual([...tiedTo(map.ties, "wa")].sort(), ["door", "wa"]);
  const [wa, door] = [at(map, "wa"), at(map, "door")];
  assert.equal(wa.x + wa.w / 2, door.x + door.w / 2);
  assert.deepEqual([...tiedTo(map.ties, "lost")], ["lost"]);
  assert.ok(at(map, "lost"));
});

test("a project with no agent of its own is left out, and an agent whose project is gone still shows", () => {
  const map = placeAgents([{ id: "a", kind: "free", project: "old" }], ["empty"], [], ROOM);
  assert.deepEqual(map.projects, []);
  assert.equal(map.agents[0]?.id, "a");
});
