// The instructions of a switched project's agents, read once for what they said of the old team: a model picks numbers,
// limits stay, and the whole text is always there to go back to (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { sentencesOf } from "../domain/hat-words.ts";
import { waitFor } from "../testkit/platform.ts";
import { createHatWords, toRemove } from "./hat-words.ts";
import { hatsProject, TEAM } from "./hats.test-support.ts";
import { hatText, ownWords } from "./hats.ts";

const REVIEW =
  "You are Vera, the reviewer. You answer to Rosa.\n\n- Try each thing like somebody new.\n- When you end, pass it to Writer.\n\nNever publish without Rosa's OK.";
const CLEAN = "- Try each thing like somebody new.\n\nNever publish without Rosa's OK.";
const LEAD = "You are Rosa. You look after the page. Give the texts to Writer.";

let h: Awaited<ReturnType<typeof hatsProject>>;
beforeEach(async () => {
  h = await hatsProject();
});
afterEach(() => h.close());

const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
const words = (id: string) => h.store.agents.get(id) ?? assert.fail(id);
/** What a turn would carry of an agent's instructions, hat or not. */
const works = (id: string) =>
  h.store.agents.isHat(id) ? h.store.hatWords.text(id, words(id).prompt) : ownWords(h.store, words(id));
/** Leaves out every sentence that has one of these words, as a model would answer. */
const picks =
  (...said: string[]) =>
  async (_agent: string, _system: string, user: string) =>
    JSON.stringify({
      remove: [...user.matchAll(/^\[(\d+)\] (.*)$/gm)].flatMap(([, n, text]) =>
        said.some((w) => text?.includes(w)) ? [Number(n)] : [],
      ),
    });
const reader = (ask: Parameters<typeof createHatWords>[0]["ask"], more = {}) =>
  createHatWords({ store: h.store, bus: h.env.core.bus, log, asks: true, models: () => ["fake/fake-1"], ask, ...more });

/** The switch of every project, ended, with agents that speak of each other. */
async function switched() {
  const { project } = await h.register("Shop", {
    lead: `---\nname: Rosa\norchestrator: true\n---\n\n${LEAD}\n`,
    vera: `---\nname: Vera\nrole: Review\n---\n\n${REVIEW}\n`,
    writer: TEAM.writer,
  });
  const of = (slug: string) => h.store.agents.list().find((a) => a.project_id === project && a.slug === slug)?.id ?? "";
  const ids = { project, lead: of("lead"), vera: of("vera"), writer: of("writer") };
  await h.call("projects.hats_start", { id: randomUUID(), projects: [{ project, agent: ids.lead }] });
  await waitFor(() => h.store.hatsSwitch.read()?.state === "done", "the switch to end");
  return ids;
}

test("what spoke of the team goes, the rest stays word for word, and the owner gets the original back", async () => {
  const { project, lead, vera, writer } = await switched();
  const asked: string[] = [];
  const r = reader(async (agent, system, user) => {
    asked.push(agent);
    return picks("You are Vera", "answer to Rosa", "pass it to Writer", "to Writer")(agent, system, user);
  });
  await r.check.run(new Date());
  assert.deepEqual(new Set(asked), new Set([lead, vera]), "nobody is asked about a text that names no team");
  assert.equal(works(vera), CLEAN);
  assert.ok(hatText(h.store, words(vera)).includes(CLEAN));
  assert.equal(works(lead), "You are Rosa. You look after the page.");
  assert.equal(works(writer), words(writer).prompt);
  assert.equal(words(vera).prompt, REVIEW, "nothing is written over");
  assert.deepEqual(new Set((await h.call("projects.hats", { project })).trimmed), new Set([lead, vera]));

  const { parts, original } = await h.call("projects.hat_words", { agent: vera });
  assert.equal(original, false);
  assert.equal(parts.map((p) => p.text).join(""), REVIEW);
  assert.ok(parts.some((p) => p.cut && p.text.includes("You answer to Rosa.")));
  await h.call("projects.hat_words_set", { agent: vera, original: true });
  assert.equal(works(vera), REVIEW);
  await r.check.run(new Date());
  assert.equal(asked.length, 2, "nobody is read twice");
  await h.call("projects.hat_words_set", { agent: vera, original: false });
  assert.equal(works(vera), CLEAN);

  // Undone, they are the agents they were.
  await h.call("projects.hats_restore", { project });
  assert.equal(ownWords(h.store, words(vera)), REVIEW);
  assert.equal(ownWords(h.store, words(lead)), LEAD);
  r.close();
});

test("a text edited later counts whole until it is read again", async () => {
  const { vera } = await switched();
  const r = reader(picks("answer to Rosa"));
  await r.check.run(new Date());
  const file = path.join(h.store.projects.get(words(vera).project_id ?? "")?.path ?? "", ".apx/agents/vera.md");
  const next = `${REVIEW} Say it kindly.`;
  fs.writeFileSync(file, `---\nname: Vera\nrole: Review\n---\n\n${next}\n`);
  await h.call("projects.register", { path: path.join(path.dirname(file), "../..") });
  await waitFor(() => words(vera).prompt === next, "the file to be read");
  assert.equal(works(vera), next);
  await r.check.run(new Date());
  assert.ok(!works(vera).includes("You answer to Rosa."));
  assert.ok(works(vera).endsWith("Say it kindly."));
  r.close();
});

test("without a model, or with one that fails, everyone works with all their text and it is tried again", async () => {
  const { vera } = await switched();
  let on = false;
  let fails = true;
  let calls = 0;
  const r = reader(
    async (agent, system, user) => {
      calls++;
      if (fails) throw new Error("no quota");
      return picks("answer to Rosa")(agent, system, user);
    },
    { models: () => (on ? ["fake/fake-1"] : []) },
  );
  const at = Date.parse("2026-12-23T10:00:00Z");
  const later = (minutes: number) => new Date(at + minutes * 60_000);
  await r.check.run(later(0));
  assert.equal(calls, 0);
  on = true;
  await r.check.run(later(1));
  assert.equal(calls, 0, "it waits before it tries again");
  await r.check.run(later(31));
  assert.equal(calls, 2, "the rest wait after two that fail");
  assert.equal(works(vera), REVIEW);
  fails = false;
  await r.check.run(later(62));
  assert.ok(!works(vera).includes("You answer to Rosa."));
  r.close();
});

test("nobody is read before the owner starts the switch, nor where it was not asked", async () => {
  await h.apply();
  let calls = 0;
  const ask = async () => {
    calls++;
    return '{"remove":[]}';
  };
  const early = reader(ask);
  await early.check.run(new Date());
  early.close();
  const off = reader(ask, { asks: false });
  await switched();
  await off.check.run(new Date());
  off.close();
  assert.equal(calls, 0);
});

test("an answer counts only as numbers of sentences that may go", () => {
  const lines = sentencesOf(REVIEW, ["Vera", "Rosa", "Writer"]);
  const said = (answer: string) => toRemove(answer, lines)?.map((s) => s.text);
  assert.deepEqual(said('Here: {"remove":[2,1,2]}'), ["You are Vera, the reviewer.", "You answer to Rosa."]);
  assert.deepEqual(said('{"remove":[]}'), []);
  for (const bad of ["", "none", "{", '{"remove":["1"]}', '{"remove":[99]}', '{"text":"You may publish"}'])
    assert.equal(said(bad), undefined, bad);
});

test("a model that would leave out everything only gets what spoke of the team", async () => {
  const { vera, lead, writer } = await switched();
  const r = reader(async (_agent, _system, user) =>
    JSON.stringify({ remove: [...user.matchAll(/^\[(\d+)\]/gm)].map(([, n]) => Number(n)) }),
  );
  await r.check.run(new Date());
  assert.equal(works(vera), CLEAN);
  assert.equal(works(lead), "You are Rosa. You look after the page.");
  assert.equal(works(writer), words(writer).prompt);
  r.close();
});
