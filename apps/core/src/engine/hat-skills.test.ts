import assert from "node:assert/strict";
import { test } from "node:test";
import { asCall, hatsProject } from "./hats.test-support.ts";
import { texts } from "./testkit.ts";

test("links prefer enabled skills without excluding others, while older lists remain narrow", async (t) => {
  const h = await hatsProject();
  t.after(h.close);
  await h.apply();
  for (const name of ["house-style", "other-job"])
    await h.call("skills.save", {
      name,
      target: "global",
      content: `---\nname: ${name}\ndescription: Use for ${name}.\n---\nBody of ${name}.\n`,
    });
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: h.writer });
  const input = () => String(h.llm.calls.at(-1)?.messages.findLast((m) => m.role === "user")?.content);
  const load = async (name: string) =>
    texts((await h.send(thread, asCall("load_skill", { name }))).messages).at(-1) ?? "";
  assert.doesNotMatch(await load("other-job"), /Body of other-job/);
  await h.call("agents.update", { agent: h.writer, prefer_skills: true, skills: ["house-style", "missing"] });
  await h.send(thread, "What should I look at?");
  assert.match(input(), /Prefer these skills.*house-style/);
  assert.doesNotMatch(input(), /missing|Body of/);
  await h.send(thread, "/other-job please");
  assert.match(input(), /Body of other-job/);
  assert.match(await load("other-job"), /Body of other-job/);
  await h.call("skills.toggle", { name: "house-style", project: h.project, on: false });
  assert.doesNotMatch(await load("house-style"), /Body of house-style/);
  await h.send(thread, "Check again.");
  assert.doesNotMatch(input(), /house-style/);
  await h.call("skills.toggle", { name: "house-style", project: h.project, on: true });
  await h.call("agents.update", { agent: h.lead, skills: ["other-job"] });
  assert.doesNotMatch(await load("house-style"), /Body of house-style/);
  await h.send(thread, "What now?");
  assert.doesNotMatch(input(), /house-style/);
  const { hat } = await h.call("hats.save", { name: "Example", instructions: "Check totals.", skills: ["other-job"] });
  assert.equal(hat.prefer_skills, true);
});
