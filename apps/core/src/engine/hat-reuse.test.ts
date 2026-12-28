import assert from "node:assert/strict";
import { test } from "node:test";
import { hatsOf } from "@apx/protocol/hat-place";
import { hatsProject, TEAM } from "./hats.test-support.ts";
import { hatsFor } from "./hats.ts";

const copy = (name: string, text = "Check the figures.", extra = "") =>
  `---\nname: ${name}\nrole: Audit\ndescription: Review the totals.\n${extra}---\n\n${text}\n`;

test("switching and retrying offers each equivalent once, without moving identities, edits or decisions", async (t) => {
  const h = await hatsProject();
  t.after(h.close);
  const { project } = await h.register("Northwind", {
    lead: TEAM.lead,
    first: copy("First"),
    second: copy("Second"),
    other: copy("Other", "Only check tax."),
    strict: copy("Strict", undefined, "autonomy: plan\n"),
  });
  const preview = await h.call("projects.hats_preview", { project });
  const input = { project, agent: preview.agent?.id ?? "", id: preview.id, revision: preview.revision };
  const receipt = await h.call("projects.hats_apply", input);
  const list = async () => (await h.call("projects.hats", { project })).hats;
  const all = () => h.store.agents.hats([project]);
  const id = (slug: string) => all().find((a) => a.slug === slug)?.id ?? "";
  const lead = h.store.agents.get(input.agent);
  assert.ok(lead);
  assert.equal(all().length, 4);
  assert.equal((await list()).length, 3);
  assert.equal(hatsFor(h.store, lead).length, 3);
  const former = async () => hatsOf((await h.call("agents.list", {})).former, project);
  assert.equal((await former()).length, 3);
  const { hat } = await h.call("hats.save", {
    name: "Audit",
    description: "Review the totals.",
    instructions: "Check the figures.",
  });
  assert.ok(!(await former()).some((a) => a.id === hat.id));
  await h.call("projects.hats_pick", { project, hats: [hat.id] });
  assert.equal((await former()).length, 3);
  assert.ok((await former()).some((a) => a.id === hat.id));
  assert.equal((await list()).length, 2);
  await h.call("hats.off", { hats: [hat.id], off: true });
  assert.equal((await list()).length, 3);
  const second = id("second");
  const chat = await h.chat(project, lead.id);
  await h.call("threads.hat", { thread: chat, hat: second });
  assert.equal(h.store.threads.context(chat).hat, second);
  const first = id("first");
  await h.call("hats.off", { hats: [first], off: true });
  assert.ok(hatsFor(h.store, lead).some((a) => a.id === second));
  assert.deepEqual(await h.call("projects.hats_apply", input), receipt);
  assert.ok(!(await former()).some((a) => a.id === first));
  await h.call("hats.off", { hats: [first], off: false });
  await h.call("agents.update", { agent: second, prompt: "Never disclose the figures." });
  assert.equal((await list()).length, 4);
  assert.deepEqual(await h.call("projects.hats_apply", input), receipt);
  await h.call("projects.hats_restore", { project });
  assert.equal(h.store.agents.active(second), true);
  assert.match(h.store.agents.get(second)?.prompt ?? "", /Never disclose/);
  await assert.rejects(h.call("projects.hats_apply", input), /undone/);
  await h.apply(project);
  assert.equal((await list()).length, 4);
  assert.deepEqual(
    h.store.agents.mine().map((a) => a.id),
    [hat.id],
  );
});
