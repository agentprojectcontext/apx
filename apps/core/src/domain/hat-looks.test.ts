// What each hat looks like: told apart inside a project, and the same every time it is read.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { HAT_SHAPES } from "@apx/protocol";
import { hatsProject, TEAM } from "../engine/hats.test-support.ts";
import { hatLooks, shapesFor } from "./hat-looks.ts";

const rows = (n: number, project = "p_acme", role = "") =>
  Array.from({ length: n }, (_, i) => ({
    id: `${project}/agent-${i}`,
    name: `Agent ${i}`,
    role,
    project_id: project,
    created_at: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
  }));
const shapes = (looks: ReturnType<typeof hatLooks>) => [...looks.values()].map((l) => l.shape);

test("no two hats of a project look the same until every drawing is taken, whatever their jobs", () => {
  for (const role of ["", "Revisión"]) {
    assert.equal(new Set(shapes(hatLooks(rows(HAT_SHAPES.length, "p_acme", role)))).size, HAT_SHAPES.length);
    assert.equal(hatLooks(rows(HAT_SHAPES.length + 3, "p_acme", role)).size, HAT_SHAPES.length + 3);
  }
});

test("a hat added later changes no other one, whatever its name, and another project's do not count", () => {
  const before = hatLooks(rows(6));
  const later = { ...rows(1)[0], id: "p_acme/a-first-by-name", created_at: "2026-02-01T00:00:00Z" } as ReturnType<
    typeof rows
  >[number];
  const now = hatLooks([later, ...rows(6).reverse(), ...rows(8, "p_northwind")]);
  for (const [id, look] of before) assert.deepEqual(now.get(id), look, id);
});

test("a hat gets the drawing of its job, in English and in Spanish, by what it says first", () => {
  for (const [role, shape] of [
    ["Revisión", "deerstalker"],
    ["Reviews what ships", "deerstalker"],
    ["Diseño", "beret"],
    ["Diseño de la web", "beret"],
    ["Código", "visor"],
    ["Backend engineer", "visor"],
    ["Números", "bowler"],
    ["Ventas", "boater"],
    ["Soporte", "cap"],
    ["Customer support", "cap"],
    ["Ideas", "wizard"],
    ["Edición de textos", "beanie"],
    ["DevOps", "hardhat"],
  ] as const)
    assert.equal(shapesFor(role)[0], shape, role);
  assert.deepEqual(shapesFor("Vera", null), [], "a name says no job");
  assert.deepEqual(shapesFor(null, "Ventas Norte"), shapesFor("Ventas"), "with no role, its name may");
});

test("the drawing somebody chose stays, and the others step past it", () => {
  const looks = hatLooks(rows(2, "p_acme", "Diseño"), { "p_acme/agent-1": "beret" });
  assert.equal(looks.get("p_acme/agent-1")?.shape, "beret");
  assert.notEqual(looks.get("p_acme/agent-0")?.shape, "beret");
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
