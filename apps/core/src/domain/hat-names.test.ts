// A hat is called by what it is for, and its agent's own name goes on finding it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hatsProject } from "../engine/hats.test-support.ts";
import { hatInWords, wearNamed } from "../engine/hats.ts";
import { hatNames } from "./hat-names.ts";

const hat = (id: string, name: string, role: string | null, project_id = "p_acme") => ({ id, name, role, project_id });
const names = (...hats: ReturnType<typeof hat>[]) => [...hatNames(hats).values()];

test("it is its role; with none, or one too long to be a name, it keeps its own", () => {
  assert.deepEqual(names(hat("a", "Vera", " Copy  review. ")), ["Copy review"]);
  assert.deepEqual(names(hat("a", "Vera", ""), hat("b", "Tomas", null)), ["Vera", "Tomas"]);
  assert.deepEqual(names(hat("a", "Vera", "Design, brand and everything a visitor sees first")), ["Design"]);
  assert.deepEqual(names(hat("a", "Vera", "Looks after everything a visitor sees when the page opens")), ["Vera"]);
});

test("two alike in a project say whose each was; in different ones they do not meet", () => {
  assert.deepEqual(names(hat("a", "Vera", "Review"), hat("b", "Tomas", "review")), ["Review (Vera)", "review (Tomas)"]);
  assert.deepEqual(names(hat("a", "Vera", "Review"), hat("b", "Tomas", "Review", "p_northwind")), ["Review", "Review"]);
});

test("a project's hats read by what they do everywhere, and both names put one on", async () => {
  const h = await hatsProject();
  try {
    await h.apply();
    const { writer } = h;
    const seen = (await h.call("projects.hats", { project: h.project })).hats.find((x) => x.id === writer);
    assert.deepEqual([seen?.name, seen?.was], ["Writes the copy", "Writer"]);
    // Who spoke in a chat from before goes on under its own name.
    const former = (await h.call("agents.list", {})).former.find((a) => a.id === writer);
    assert.deepEqual([former?.name, former?.hat_name], ["Writer", "Writes the copy"]);
    const thread = h.store.threads.get(await h.chat());
    assert.ok(thread);
    for (const ref of ["writes the copy", "Writer"]) {
      assert.equal(wearNamed(h.store, thread, ref)?.id, writer, ref);
      wearNamed(h.store, thread, null);
    }
    assert.equal(hatInWords(h.store, thread, "@Writer the title"), writer);
  } finally {
    await h.close();
  }
});
