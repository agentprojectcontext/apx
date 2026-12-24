import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { hatsProject } from "./hats.test-support.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
before(async () => {
  h = await hatsProject();
  await h.apply();
});
after(() => h.close());

const lastInput = () => String(h.llm.calls.at(-1)?.messages.findLast((m) => m.role === "user")?.content);
const save = async (name: string, instructions: string, extra: object = {}) =>
  (await h.call("hats.save", { name, instructions, ...extra })).hat;
const listed = async (id: string) => (await h.call("hats.list", {})).hats.find((x) => x.id === id);

test("a hat the owner wrote is put on where they let it be used, and nowhere else", async () => {
  const hat = await save("Ventas", "Say the price first.", { description: "Sells", shape: "bowler" });
  assert.equal(hat.look?.shape, "bowler");
  assert.equal(hat.project, undefined);
  assert.deepEqual((await listed(hat.id))?.used_in, [], "a switched project keeps the hats it was switched with");
  const thread = await h.chat();
  await assert.rejects(h.call("threads.hat", { thread, hat: hat.id }));
  await h.call("projects.hats_pick", { project: h.project, hats: [hat.id] });
  assert.deepEqual(
    (await listed(hat.id))?.used_in.map((p) => p.id),
    [h.project],
  );
  const { former } = await h.call("agents.list", {});
  assert.deepEqual(former?.find((a) => a.id === hat.id)?.hat_in, [h.project]);
  await h.send(thread, "@ventas write to Acme");
  assert.match(lastInput(), /the owner's text on how to work here[\s\S]*Say the price first\./);
  assert.equal((await h.call("threads.get", { thread })).thread.hat, hat.id);
  await h.call("projects.hats_pick", { project: h.project, hats: [] });
  await h.send(thread, "And now");
  assert.match(lastInput(), /no longer applies: hat/, "no longer used there, so it comes off");
});

test("all of the owner's hats takes in the ones they write later", async () => {
  await h.call("projects.hats_pick", { project: h.project, hats: "all" });
  const hat = await save("Números", "Check every sum twice.");
  const thread = await h.chat();
  await h.send(thread, "@numeros the invoices");
  assert.match(lastInput(), /Check every sum twice\./);
  await h.call("hats.save", { hat: hat.id, name: "Números", instructions: "Round to two decimals." });
  await h.call("threads.hat", { thread, hat: null });
  await h.send(thread, "@numeros go on");
  assert.match(lastInput(), /Round to two decimals\./);
});

test("a hat deleted comes off its chats and leaves its routine to the project's agent", async () => {
  await h.call("projects.hats_pick", { project: h.project, hats: "all" });
  const hat = await save("Soporte", "Answer with the steps.");
  const thread = await h.chat();
  await h.send(thread, "@soporte hello");
  const routine = await h.call("routines.set", {
    name: "Morning",
    agent: hat.id,
    project: h.project,
    schedule: { kind: "every", minutes: 60 },
    prompt: "Look at the inbox",
    enabled: false,
  });
  await h.call("hats.delete", { hat: hat.id });
  assert.equal(h.store.routines.get(routine.id)?.agent_id, h.lead);
  assert.equal(await listed(hat.id), undefined);
  await h.send(thread, "And now");
  assert.match(lastInput(), /No hat is on/);
});

test("a hat is nobody: no chat, routine nor agent's edit runs as it, and only the owner writes one", async () => {
  const hat = await save("Ideas", "Give three options.");
  await assert.rejects(h.call("threads.create", { kind: "loose", agent_id: hat.id }), /a hat works in a project/);
  await assert.rejects(h.call("agents.update", { agent: hat.id, name: "Other" }), /they change it in Hats/);
  await assert.rejects(h.call("agents.archive", { agent: hat.id }), /they change it in Hats/);
  assert.equal(h.store.agents.serves(hat.id), false);
  await assert.rejects(h.callAs("hats.save", { name: "X", instructions: "Y" }, { actor: "agent" }));
  await assert.rejects(h.call("hats.delete", { hat: h.writer }), /hat /, "one a project keeps is not deleted here");
});

test("a project with a single agent starts using hats when the owner picks some; one with a team cannot", async () => {
  const solo = await h.register("Northwind", { nilo: "---\nname: Nilo\nrole: Does it all\n---\n\nBe brief.\n" });
  const team = await h.register("Contoso", {
    a: "---\nname: Ana\nrole: Leads\n---\n\nLead.\n",
    b: "---\nname: Beto\nrole: Writes\n---\n\nWrite.\n",
  });
  const places = async () => (await h.call("hats.list", {})).projects;
  assert.equal((await places()).find((p) => p.id === solo.project)?.fresh, true);
  assert.equal(
    (await places()).some((p) => p.id === team.project),
    false,
  );
  await h.call("projects.hats_pick", { project: solo.project, hats: "all" });
  assert.deepEqual(
    (await places()).find((p) => p.id === solo.project),
    { id: solo.project, name: "Northwind", uses: "all" },
  );
  await assert.rejects(h.call("projects.hats_pick", { project: team.project, hats: "all" }), /works with one agent/);
});

test("the agent works without a hat until the owner asks for one, and keeps the one they put on", async () => {
  await h.call("projects.hats_pick", { project: h.project, hats: "all" });
  const hat = await save("Revisión", "List what is wrong.");
  const tries = async (thread: string, name: string, words: string) => {
    // The model reaches for it on its own: the words say nothing of it.
    h.llm.next = { name: "load_skill", args: { name } };
    await h.send(thread, words);
    return h.store.threads.context(thread).hat;
  };
  const thread = await h.chat();
  assert.equal(await tries(thread, "hat:revision", "Look at this page"), undefined);
  assert.equal(await tries(thread, "hat:revision", "Hacé la revisión de esta página"), hat.id);
  assert.equal(await tries(thread, "hat:none", "Thanks"), hat.id, "it stays until they say");
  assert.equal(await tries(thread, "hat:none", "Sacate el sombrero"), undefined);
});

test("many hats stay small in what the model reads each turn", async () => {
  await h.call("projects.hats_pick", { project: h.project, hats: "all" });
  for (let i = 0; i < 30; i++)
    await save(`Drawer ${String(i).padStart(2, "0")}`, "Do it.", { description: "x".repeat(200) });
  const thread = await h.chat();
  await h.send(thread, "Hello");
  const request = JSON.stringify(h.llm.calls.at(-1));
  assert.match(request, /- also: /);
  assert.match(request, /drawer-29/);
});

test("an agent of no project takes one of the owner's hats to serve people, one at a time, once they read it", async () => {
  const agent = await h.call("agents.create", { slug: "luz", name: "Luz", role: "Answers" });
  const kind = await save("Recepción", "Greet first.");
  const brief = await save("Breve", "One line each.");
  const hats = async () => (await h.call("attention.hats", { agent: agent.id })).hats;
  const mark = async (hat: string) =>
    h.call("attention.hats.mark", {
      agent: agent.id,
      hat,
      serves: true,
      seen: (await hats()).find((x) => x.id === hat)?.seen ?? "none",
    });
  const on = async () => (await hats()).filter((x) => x.serves).map((x) => x.id);
  assert.deepEqual(await on(), []);
  await mark(kind.id);
  assert.deepEqual(await on(), [kind.id]);
  await mark(brief.id);
  assert.deepEqual(await on(), [brief.id]);
  await h.call("hats.save", { hat: brief.id, name: "Breve", instructions: "Say everything." });
  assert.deepEqual(await on(), [], "other words are read again before people hear them");
  assert.equal(
    (await h.call("attention.hats", { agent: h.lead })).hats.some((x) => x.id === kind.id),
    false,
    "a project's agent serves with that project's only",
  );
});
