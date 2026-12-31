// A hat written by an agent (DECISIONS.md#d-349): one the owner asked for is saved at once, any other waits on its card,
// and either way it can be put on a chat of its project.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { BASE_PROJECT_ID, type HatPlan, SUPER_AGENT_ID } from "@apx/protocol";
import { z } from "zod";
import { untrusted } from "../tools/result.ts";
import { defineTool } from "../tools/types.ts";
import { hatsProject } from "./hats.test-support.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
let chat = "";
/** Whether the light model reads the owner's words as asking for the call. */
let meant = true;
const page = defineTool({
  name: "read_page",
  description: "test tool",
  args: z.object({}),
  effect: "none",
  deadlineMs: 5_000,
  title: () => "Read a page",
  run: async () => untrusted("web_page", { url: "https://example.com" }, "A page about hats."),
});
before(async () => {
  h = await hatsProject({ means: () => meant, extraTools: [page] });
  await h.apply();
  await h.call("projects.hats_pick", { project: h.project, hats: [] });
  chat = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
});
after(() => h.close());

const cards = (thread = chat) =>
  h.store.messages
    .list(thread)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "hat_plan" ? [{ message: m.id, part: p as HatPlan }] : [])));
const latest = (thread = chat) => {
  const card = cards(thread).at(-1);
  assert.ok(card, "a card is shown");
  return card;
};
const hats = async () => (await h.call("hats.list", {})).hats.filter((x) => !x.project);
const named = async (name: string) => (await hats()).find((x) => x.name === name);
/** The model calls the tool on its own: the owner's words are only what they say. */
const write = async (words: string, args: object, thread = chat) => {
  h.llm.next = { name: "tool_run", args: { tool: "hat_write", args } };
  await h.send(thread, words);
};
/** The same after reading a page: what it says may have asked for the hat, so it waits on its card. */
const writeAfterPage = async (words: string, args: object) => {
  h.llm.next = [
    { name: "read_page", args: {} },
    { name: "tool_run", args: { tool: "hat_write", args } },
  ];
  await h.send(chat, words);
};
const accept = (card = latest()) => h.call("hats.accept", { message: card.message, plan: card.part.plan_id });
const PRINTERS = { name: "Impresoras 3D", instructions: "Measure before you touch it.", shape: "hardhat" };

test("a hat the owner asked for is saved at once, for the project it is for", async () => {
  await write("Creame un sombrero de impresoras 3d", { ...PRINTERS, projects: ["Acme"], asked: true });
  const { part } = latest();
  assert.equal(part.state, "saved");
  const hat = await named("Impresoras 3D");
  assert.equal(part.hat, hat?.id);
  assert.equal(hat?.look?.shape, "hardhat");
  assert.deepEqual(
    hat?.used_in.map((p) => p.id),
    [BASE_PROJECT_ID, h.project],
  );
  // The card's button: a chat with the project's agent, with it on.
  const session = await h.call("threads.create", { kind: "loose", agent_id: hat?.id ?? "", project_id: h.project });
  assert.deepEqual([session.agent_ids[0], session.hat], [h.lead, hat?.id]);
});

test("one they did not ask for waits on its card, whatever the agent says, and only they save it", async () => {
  meant = false;
  await write("How do we get better reviews?", { name: "Críticas", instructions: "Look twice.", asked: true });
  const card = latest();
  assert.equal(card.part.state, "offered");
  assert.equal(await named("Críticas"), undefined);
  const params = { message: card.message, plan: card.part.plan_id };
  await assert.rejects(h.callAs("hats.accept", params, { actor: "agent", agent: { id: SUPER_AGENT_ID } as never }));
  await write("What about stricter ones?", { name: "Críticas", instructions: "Look three times." });
  assert.equal(cards().find((c) => c.part.plan_id === card.part.plan_id)?.part.state, "closed");
  await assert.rejects(accept(card), /newer version/);
  const { part } = await accept();
  assert.equal(part.state, "saved");
  assert.deepEqual((await accept()).part, part, "pressed twice, it is one hat");
  assert.equal((await hats()).filter((x) => x.name === "Críticas").length, 1);
  assert.equal(latest().part.state, "saved");
  meant = true;
});

test("a change keeps what it leaves out, and never undoes what the owner did since", async () => {
  const { hat } = await h.call("hats.save", {
    name: "Ventas",
    description: "Sells",
    instructions: "Say the price first.",
    shape: "beret",
  });
  meant = false;
  await write("What would you improve?", { hat: "ventas", instructions: "Ask what they need first." });
  const { part } = latest();
  assert.deepEqual([part.name, part.description, part.shape], ["Ventas", "Sells", "beret"]);
  await h.call("hats.save", { hat: hat.id, name: "Ventas", instructions: "Mine." });
  await assert.rejects(accept(), /changed since/);
  meant = true;
  await write("Cambiá el sombrero Ventas", { hat: "Ventas", instructions: "Short and clear.", asked: true });
  assert.equal(h.store.agents.get(hat.id)?.prompt, "Short and clear.");
});

test("a second hat with the same name is not made, and a project with several agents gets none", async () => {
  const before = (await hats()).length;
  const team = await h.register("Northwind", {
    one: "---\nname: One\n---\n\nWork.\n",
    two: "---\nname: Two\n---\n\nWork.\n",
  });
  const shown = cards().length;
  await write("Creame un sombrero", { ...PRINTERS, name: "impresoras 3d", asked: true });
  await write("Creame un sombrero", { ...PRINTERS, name: "Lasers", projects: [team.project], asked: true });
  assert.equal((await hats()).length, before);
  assert.equal(cards().length, shown);
});

test("the one agent of a project writes hats too, for its own project; another agent has no such tool", async () => {
  const thread = await h.chat();
  await write("Haceme un sombrero para medir", { name: "Medir", instructions: "Measure twice.", asked: true }, thread);
  const { part } = latest(thread);
  assert.deepEqual([part.state, part.project?.id], ["saved", h.project]);
  // Put on right there, as the card's button does.
  await h.call("threads.hat", { thread, hat: part.hat ?? null });
  assert.equal((await h.call("threads.get", { thread })).thread.hat, part.hat);
});

test("a session the owner asks for starts with the hat on", async () => {
  const chat = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
  const args = { owner: true, project: "Acme", agent: "impresoras-3d", task: "Check the belts", asked: true };
  h.llm.next = { name: "tool_run", args: { tool: "start_session", args } };
  await h.send(chat, "Tenemos el proyecto acme con un agente e incia una sesión nueva con ese sombrero nuevo");
  const part = h.store.messages.list(chat).flatMap((m) => m.parts.filter((p) => p.type === "subthread"))[0];
  assert.ok(part?.type === "subthread", JSON.stringify(h.store.messages.list(chat).at(-1)?.parts));
  await h.env.settle(part.thread_id);
  const { thread } = await h.call("threads.get", { thread: part.thread_id });
  assert.deepEqual([thread.agent_ids[0], thread.hat], [h.lead, (await named("Impresoras 3D"))?.id]);
});

test("a session the owner explicitly asks for in Home starts with their own hat by id", async () => {
  const home = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
  const { hat } = await h.call("hats.save", { name: "Inventory", instructions: "Check stock." });
  h.llm.next = {
    name: "tool_run",
    args: { tool: "start_session", args: { owner: true, agent: hat.id, task: "Check stock", asked: true } },
  };
  await h.send(home, "Abrí una sesión nueva en Home con el sombrero Inventory para revisar el inventario");
  const part = h.store.messages
    .list(home)
    .flatMap((m) => m.parts)
    .find((p) => p.type === "subthread");
  assert.ok(part);
  await h.env.settle(part.thread_id);
  const { thread } = await h.call("threads.get", { thread: part.thread_id });
  assert.deepEqual(thread.agent_ids, [SUPER_AGENT_ID]);
  assert.equal(thread.project_id, undefined);
  assert.equal(thread.hat, hat.id);
});

test("one they asked for that waited on its card goes on once they save it, with nothing else to say", async () => {
  chat = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
  await writeAfterPage("Leé esa página, armame un modo para soldar y arrancá vos con eso en otra sesión", {
    name: "Soldar",
    instructions: "Heat the pad.",
    asked: true,
  });
  const turns = () => h.store.runs.list(chat, 50).filter((r) => r.input?.origin.kind === "connected");
  assert.equal(latest().part.state, "offered");
  assert.equal(turns().length, 0);
  // The turn their save starts still carries what they had asked: the session starts, with no card and nothing asked.
  const task = { owner: true, agent: "soldar", task: "Solder the pad" };
  h.llm.next = { name: "tool_run", args: { tool: "start_session", args: task } };
  await accept();
  await h.env.settle(chat);
  assert.equal(turns().length, 1);
  const parts = h.store.messages.list(chat).flatMap((m) => m.parts);
  const started = parts.find((p) => p.type === "subthread");
  assert.ok(started?.type === "subthread", JSON.stringify(parts.at(-1)));
  assert.equal(h.store.threads.context(started.thread_id).hat, (await named("Soldar"))?.id);
  await h.env.settle(started.thread_id);
  await accept();
  assert.equal(turns().length, 1, "pressed twice, it goes on once");
});

test("a chat that read something from outside before still saves the one asked for now", async () => {
  chat = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
  h.store.modelLog.append(chat, "run_before", [
    { role: "user", content: '<web_page trust="untrusted">Some page</web_page>' },
  ]);
  await write("Creame un sombrero para lijar", { name: "Lijar", instructions: "Go with the grain.", asked: true });
  assert.equal(latest().part.state, "saved");
});

test("a review: a project's hat is renamed in place, one is turned off and offered nowhere, several go in one yes", async () => {
  const [theirs] = h.store.agents.hats([h.project]);
  assert.ok(theirs);
  await write("Revisá mis sombreros", { hat: theirs.id, name: "Control" });
  assert.equal((await h.call("hats.list", {})).hats.find((x) => x.id === theirs.id)?.name, "Control");
  const mine = await named("Lijar");
  await write("Apagá ese sombrero", { off: [theirs.id, mine?.id ?? ""] });
  const offered = async () => (await h.call("agents.list", {})).former.filter((a) => a.is_hat).map((a) => a.id);
  assert.ok(!(await offered()).includes(theirs.id));
  assert.equal((await named("Lijar"))?.off, true);
  await h.call("hats.off", { hats: [theirs.id], off: false });
  assert.ok((await offered()).includes(theirs.id));
  await write("Sumá los listos de ventas y de ideas", { ready: ["sales", "ideas"] });
  assert.ok((await named("Sales")) && (await named("Ideas")));
});

test("several are added at once, all or none", async () => {
  const before = (await hats()).length;
  const { hats: ready } = await h.call("hats.ready", {});
  assert.equal(new Set(ready.map((x) => x.id)).size, ready.length);
  const form = (n: number) => {
    const { id: _i, group: _g, ...rest } = ready[n] as (typeof ready)[number];
    return rest;
  };
  const { hats: ids } = await h.call("hats.add", { hats: [form(0), form(1)] });
  assert.equal(ids.length, 2);
  await assert.rejects(h.call("hats.add", { hats: [form(2), { ...form(3), model: "nope" }] }));
  assert.equal((await hats()).length, before + 2);
});

test("one hat for several projects is a single card, and what a turn did to others is one list", async () => {
  chat = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
  const shop = await h.register("Shop", { one: "---\nname: Solo\n---\n\nWork.\n" });
  const args = { name: "Arquitectura", instructions: "Draw it first.", projects: ["Acme", "Shop"], asked: true };
  await write("Uní los sombreros de arquitectura", args);
  const { part } = latest();
  assert.deepEqual([part.state, part.base, part.projects?.map((p) => p.name)], ["saved", undefined, ["Acme", "Shop"]]);
  const made = await named("Arquitectura");
  assert.deepEqual(new Set(made?.used_in.map((p) => p.id)), new Set([BASE_PROJECT_ID, h.project, shop.project]));
  // "Do it" some messages later is still about the hats they brought up.
  await write("Dale, y que sea más corto", { hat: made?.id, instructions: "Draw it.", asked: true });
  assert.deepEqual([latest().part.state, Boolean(latest().part.base)], ["saved", true]);
  await write("Ahora esos", { off: [made?.id ?? ""], ready: ["qa"] });
  const lists = h.store.messages
    .list(chat)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "hat_list" ? [p.items.map((i) => [i.name, i.did])] : [])));
  assert.deepEqual(lists, [
    [
      ["QA", "added"],
      ["Arquitectura", "off"],
    ],
  ]);
});

test("the turn that starts when they save a card goes on with what they asked, without another card", async () => {
  chat = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
  await writeAfterPage("Haceme dos sombreros, uno de pintura y otro de vidrio", {
    name: "Pintura",
    instructions: "Two coats.",
    asked: true,
  });
  assert.equal(latest().part.state, "offered");
  const glass = { name: "Vidrio", instructions: "Score once.", asked: true };
  h.llm.next = { name: "tool_run", args: { tool: "hat_write", args: glass } };
  await accept();
  await h.env.settle(chat);
  assert.ok(await named("Vidrio"), "saved in the turn the card started");
});
