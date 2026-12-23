// What each hat looks like: told apart inside a project, and the same every time it is read.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { HAT_COLORS, HAT_SHAPES } from "@apx/protocol";
import { hatsProject, TEAM } from "../engine/hats.test-support.ts";
import { hatLooks } from "./hat-looks.ts";

const rows = (n: number, project = "p_acme") =>
  Array.from({ length: n }, (_, i) => ({
    id: `${project}/agent-${i}`,
    project_id: project,
    created_at: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
  }));
const pairs = (looks: ReturnType<typeof hatLooks>) => [...looks.values()].map((l) => `${l.shape}:${l.color}`);

test("the hats of a project share neither shape nor color while there are enough of each", () => {
  const looks = [...hatLooks(rows(HAT_COLORS.length)).values()];
  assert.equal(new Set(looks.map((l) => l.shape)).size, HAT_COLORS.length);
  assert.equal(new Set(looks.map((l) => l.color)).size, HAT_COLORS.length);
});

test("no two hats of a project look the same until every combination is taken", () => {
  const all = HAT_SHAPES.length * HAT_COLORS.length;
  assert.equal(new Set(pairs(hatLooks(rows(all)))).size, all);
  assert.equal(hatLooks(rows(all + 3)).size, all + 3);
});

test("a hat added later changes no other one, whatever its name, and another project's do not count", () => {
  const before = hatLooks(rows(6));
  const later = { id: "p_acme/a-first-by-name", project_id: "p_acme", created_at: "2026-02-01T00:00:00Z" };
  const now = hatLooks([later, ...rows(6).reverse(), ...rows(8, "p_northwind")]);
  for (const [id, look] of before) assert.deepEqual(now.get(id), look, id);
});

let h: Awaited<ReturnType<typeof hatsProject>>;
before(async () => {
  h = await hatsProject();
});
after(() => h.close());

test("a hat looks the same before the switch, in the project, and beside the chats that wear it", async () => {
  const { project } = await h.register("Northwind", TEAM);
  const look = (list: ReadonlyArray<{ id: string; look?: unknown }>) =>
    Object.fromEntries(list.map((x) => [x.id, x.look]));
  const preview = look((await h.call("projects.hats_preview", { project })).hats);
  assert.equal(Object.values(preview).filter(Boolean).length, 2);
  await h.apply(project);
  assert.deepEqual(look((await h.call("projects.hats", { project })).hats), preview);
  const { agents, former } = await h.call("agents.list", {});
  assert.deepEqual(look(former.filter((a) => a.project_id === project)), preview);
  assert.ok(agents.every((a) => a.look === undefined));
  await h.call("projects.hats_restore", { project });
  const back = await h.call("agents.list", {});
  assert.ok(back.agents.filter((a) => a.project_id === project).every((a) => a.look === undefined));
});

test("a hat whose file goes redraws no other one, and the chat wearing it keeps its drawing", async () => {
  const { project } = await h.register("Fabrikam", {
    ...TEAM,
    ...Object.fromEntries(["ada", "bea", "cal", "dan"].map((s) => [s, TEAM.writer])),
  });
  await h.apply(project);
  const former = async () =>
    new Map((await h.call("agents.list", {})).former.filter((a) => a.project_id === project).map((a) => [a.id, a]));
  const before = await former();
  assert.ok([...before.values()].every((a) => a.is_hat && a.look));
  for (const gone of [...before.keys()].slice(0, 2)) {
    h.env.core.store.agents.archive(gone);
    const now = await former();
    for (const [id, a] of before) assert.deepEqual(now.get(id)?.look, a.look, `${id} after ${gone} went`);
    assert.equal(now.get(gone)?.is_hat, undefined, "it can no longer be put on");
  }
});
