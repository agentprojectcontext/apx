import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { BASE_PROJECT_ID, SUPER_AGENT_ID } from "@apx/protocol";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { waitFor } from "../testkit/platform.ts";
import { asCall, hatsProject } from "./hats.test-support.ts";
import { callTool, inputsOrEnd, say, scriptedLlm } from "./testkit.ts";

const llm = scriptedLlm((req, { said, afterTool }) => {
  if (afterTool) return say(String(req.messages.at(-1)?.content));
  const at = said.indexOf('{"name"');
  if (at < 0) return say("SKIP");
  const { name, args } = JSON.parse(said.slice(at, said.lastIndexOf("}") + 1)) as { name: string; args: object };
  return callTool("edit", name, args);
});
let h: Awaited<ReturnType<typeof hatsProject>>;
let clock = new Date(2026, 10, 4, 8, 0);
before(async () => {
  h = await hatsProject({ llm, clock: () => clock, superAgentAutonomy: "auto" });
  await h.apply();
});
after(() => h.close());
const lastInput = () => String(llm.calls.at(-1)?.messages.findLast((m) => m.role === "user")?.content);
const chat = (agent_id = SUPER_AGENT_ID, project_id?: string) =>
  h.call("threads.create", { kind: "loose", agent_id, project_id });
const save = async (name: string) => (await h.call("hats.save", { name, instructions: `Always check ${name}.` })).hat;

test("any agent with no project wears the owner's hats, in Home and in a chat of its own, never in a project's", async () => {
  const hat = await save("Ledger");
  const home = await chat();
  const stranger = await h.call("agents.create", { name: "Helper", slug: "helper" });
  for (const thread of [HOME_THREAD_ID, (await chat(stranger.id)).id]) {
    await h.call("threads.hat", { thread, hat: hat.id });
    assert.equal((await h.call("threads.get", { thread })).thread.hat, hat.id);
    await h.send(thread, "Check this");
    assert.match(lastInput(), /Always check Ledger/);
    await h.call("threads.hat", { thread, hat: null });
  }
  for (const other of [await chat(SUPER_AGENT_ID, h.project), await chat(h.lead, h.project)]) {
    await assert.rejects(h.call("threads.hat", { thread: other.id, hat: hat.id }));
    await h.send(other.id, "@ledger check this");
    assert.doesNotMatch(lastInput(), /Always check Ledger/);
  }
  await assert.rejects(h.call("threads.hat", { thread: home.id, hat: h.writer }));
  await h.send(home.id, "@ledger check this");
  assert.equal((await h.call("threads.get", { thread: home.id })).thread.hat, hat.id);
  assert.match(lastInput(), /Always check Ledger/);
  const started = await chat(hat.id);
  assert.deepEqual(started.agent_ids, [SUPER_AGENT_ID]);
  assert.equal(started.project_id, undefined);
  assert.equal(started.hat, hat.id);
  await h.call("threads.hat", { thread: home.id, hat: null });
  await h.send(home.id, "Check again");
  assert.match(lastInput(), /No hat is on/);
  await h.call("hats.off", { hats: [hat.id], off: true });
  await assert.rejects(chat(hat.id), /turned off/);
  await h.send(started.id, "Check again");
  assert.match(lastInput(), /Always check Ledger/, "existing chats keep the hat they were wearing");
});

test("the base project chooses which hats its agents use, as any project does", async () => {
  const one = await save("Stock");
  const other = await save("Prices");
  const place = async () => (await h.call("hats.list", {})).projects[0];
  assert.deepEqual([(await place())?.id, (await place())?.uses], [BASE_PROJECT_ID, "all"]);
  await h.call("projects.hats_pick", { project: BASE_PROJECT_ID, hats: [one.id] });
  assert.equal((await place())?.uses, "chosen");
  const { id: thread } = await chat();
  await h.call("threads.hat", { thread, hat: one.id });
  await assert.rejects(h.call("threads.hat", { thread, hat: other.id }));
  const { former } = await h.call("agents.list", {});
  assert.equal(former?.find((a) => a.id === other.id)?.hat_base, false);
  assert.equal(former?.find((a) => a.id === one.id)?.hat_base, undefined);
  await h.call("projects.hats_pick", { project: BASE_PROJECT_ID, hats: "all" });
  await h.call("threads.hat", { thread, hat: other.id });
});

test("an approved in-place routine edit keeps its settings and its scheduled run wears the global hat", () =>
  scheduledHat(SUPER_AGENT_ID));

test("a global routine also runs with an installation's original super-agent id", async () => {
  const secretary = h.store.agents.get(SUPER_AGENT_ID);
  assert.ok(secretary);
  const wearer = "original-secretary";
  h.store.agents.upsert({ ...secretary, id: wearer });
  h.store.threads.handOver("home", secretary.id, wearer);
  h.store.agents.archive(secretary.id);
  await scheduledHat(wearer);
});

async function scheduledHat(wearer: string) {
  clock = new Date(2026, 10, 4, 8, 0);
  const old = await h.call("agents.create", { name: "Reporter", slug: `reporter-${wearer}` });
  const hat = await save(wearer === SUPER_AGENT_ID ? "Digest" : "Digest Plus");
  const r = await h.call("routines.set", {
    name: "Inbox digest",
    agent: old.id,
    schedule: { kind: "cron", cron: "30 8 * * 1-5" },
    prompt: "Check the inbox and say SKIP if empty.",
    action: "agent",
    pre_command: "echo quiet-inbox",
    post_command: "echo pipeline-finished",
    call_model: "succeeds",
    anchor: true,
    max_steps: 12,
    autonomy: "manual",
    enabled: true,
  });
  const home = await chat(wearer);
  await h.call("threads.send", { thread: home.id, text: asCall("routine_set", { routine: r.id, agent: hat.id }) });
  const [card] = await inputsOrEnd(h.env.client, home.id);
  assert.equal(card?.tool, "routine_set");
  assert.equal(h.store.routines.get(r.id)?.agent_id, old.id, "nothing changes before approval");
  await h.call("runs.respond", { input: card?.id ?? "", decision: "approve" });
  await h.env.settle(home.id);
  const saved = (await h.call("routines.list", {})).routines.find((item) => item.id === r.id);
  assert.ok(saved);
  assert.deepEqual(saved, { ...r, agent_id: hat.id, updated_at: saved.updated_at });
  assert.equal(h.store.agents.active(old.id), true, "the edit does not change the old agent");

  clock = new Date(2026, 10, 4, 8, 31);
  h.env.core.scheduler.tick();
  const runs = async () => (await h.call("routines.runs", { routine: r.id })).runs;
  await waitFor(async () => (await runs())[0]?.delivered === false, "the scheduled run finishes without delivery");
  const [run] = await runs();
  assert.equal(run?.state, "completed");
  const { thread } = await h.call("threads.get", { thread: run?.thread_id ?? "" });
  assert.deepEqual(thread.agent_ids, [wearer]);
  assert.equal(thread.project_id, undefined);
  assert.equal(thread.hat, hat.id);
  assert.equal(thread.routine_id, r.id);
  assert.equal(h.store.threads.context(thread.id).routine_autonomy, "manual");
  assert.match(lastInput(), /Always check Digest/);
  assert.match(lastInput(), /quiet-inbox/);
  await h.call("hats.off", { hats: [hat.id], off: true });
  await assert.rejects(h.call("routines.run", { routine: r.id }), /turned off/);
  assert.equal((await runs()).length, 1);
}
