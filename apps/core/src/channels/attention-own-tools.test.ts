// An agent serving other people with tools its owner made out of a Flow and of a project's file (DECISIONS.md#d-331):
// the same identity, checks and pins as a connected service's.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { AttentionChoice } from "@apx/protocol";
import type { FlowGraph } from "@apx/protocol/flow-graph";
import { OWN_SERVICE } from "../domain/own-tools.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { asCall, hatsProject } from "../engine/hats.test-support.ts";
import { waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-own-tools";
const ANA = { id: 9001, name: "Ana", username: "ana" };
const ORDERS = `const ORDERS = { 1042: { who: 9001, state: "on its way" }, 2077: { who: 9002, state: "PRIVATE" } };`;
const FILE = `${ORDERS}
let text = "";
for await (const b of process.stdin) text += b;
const { number } = JSON.parse(text);
if (!ORDERS[number]) throw new Error("no such order");
console.log(JSON.stringify(ORDERS[number]));
`;
const FLOW: FlowGraph = {
  schemaVersion: 2,
  nodes: [
    { kind: "webhook", id: "start", label: "Start" },
    {
      kind: "js",
      id: "find",
      label: "Find",
      code: `${ORDERS} return ORDERS[input] ?? { none: true };`,
      input: { kind: "event", path: ["number"] },
      timeoutMs: 5000,
    },
  ],
  edges: [{ source: "start", target: "find" }],
  layout: [],
};
let h: Awaited<ReturnType<typeof hatsProject>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;

async function says(tool: string, args: object) {
  const n = tg.messagesTo(ANA.id).length;
  tg.message(ANA, asCall(tool, args));
  await waitFor(() => tg.messagesTo(ANA.id).length > n, "Ana answered");
  await h.env.settle(h.store.threads.byConversation("tg", String(ANA.id))?.id ?? "");
  return JSON.stringify(tg.messagesTo(ANA.id).slice(n));
}
const allow = (tool: string, more: Partial<AttentionChoice> = {}) =>
  h.call("attention.allow", {
    agent: h.lead,
    service: OWN_SERVICE,
    tool,
    choice: {
      data: "own",
      mode: "alone",
      open: ["number"],
      per_day: 30,
      proof: { path: ["who"], from: "address" },
      ...more,
    } as AttentionChoice,
  });
const stateOf = async (tool: string) =>
  (await h.call("attention.tools", { agent: h.lead })).tools.find((t) => t.tool === tool)?.state;
const input = { name: "number", about: "The order's number", required: true };

before(async () => {
  tg = await fakeTelegram(TOKEN);
  h = await hatsProject({ channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) } });
  h.store.persons.owner();
  h.store.persons.link(OWNER_ID, { channel: "tg", external_id: "9000" });
  await h.call("channels.set", {
    id: "tg",
    token: TOKEN,
    channel: {
      type: "telegram",
      agent_id: h.lead,
      strangers: "answer",
      concurrency: "queue",
      limits: { per_contact_hour: 600 },
    },
  });
  await waitFor(async () => (await h.call("channels.list", {})).channels[0]?.status === "running", "running");
});
after(async () => {
  await h.close();
  await tg.close();
});

test("a project's file answers how their order is, and nothing of anyone else's", async () => {
  const file = path.join(h.root, "orders.mjs");
  fs.writeFileSync(file, FILE);
  const draft = {
    name: "Estado de pedido",
    about: "How an order is going, by its number",
    from: { kind: "file" as const, project: h.project, file: "orders.mjs" },
    inputs: [input],
    effect: "reads" as const,
  };
  const { tool } = await h.call("own_tools.set", { agent: h.lead, tool: draft });
  assert.equal(tool.slug, "estado_de_pedido");
  assert.match(await says("own_estado_de_pedido", { number: "1042" }), /unknown tool/, "made is not allowed");

  const tried = await h.call("attention.try", {
    agent: h.lead,
    service: OWN_SERVICE,
    tool: tool.slug,
    args: { number: "1042" },
  });
  assert.deepEqual(
    tried.fields.map((f) => f.path.join(".")),
    ["who", "state"],
  );
  await assert.rejects(allow(tool.slug, { proof: undefined }), /who is writing/);
  await allow(tool.slug);
  assert.match(await says("own_estado_de_pedido", { number: "1042" }), /on its way/);
  const theirs = await says("own_estado_de_pedido", { number: "2077" });
  assert.match(theirs, /nothing of theirs was found/);
  assert.doesNotMatch(theirs, /PRIVATE/);
  assert.match(await says("own_estado_de_pedido", { number: "1; cat /etc/hosts" }), /nothing of theirs was found/);
  const person = h.store.persons.byAddress("tg", String(ANA.id))?.id ?? "";
  const { entries } = await h.call("attention.log", { person });
  assert.deepEqual([entries.at(-1)?.title, entries.at(-1)?.state], ["Estado de pedido", "done"]);

  // The file changed, whoever did it: it is off until the owner looks at it again.
  fs.appendFileSync(file, "\n// more\n");
  assert.equal(await stateOf(tool.slug), "changed");
  assert.match(await says("own_estado_de_pedido", { number: "1042" }), /unknown tool/);
});

test("a file outside the project, or one reached through a link, is no tool", async () => {
  const outside = path.join(path.dirname(h.root), "secret.mjs");
  fs.writeFileSync(outside, "console.log(1)");
  const draft = (file: string) => ({
    agent: h.lead,
    tool: { name: "X", from: { kind: "file" as const, project: h.project, file }, effect: "reads" as const },
  });
  for (const file of ["../secret.mjs", outside, "none.mjs", "."])
    await assert.rejects(h.call("own_tools.set", draft(file)), /no such file/, file);
  if (process.platform !== "win32") {
    fs.symlinkSync(outside, path.join(h.root, "link.mjs"));
    await assert.rejects(h.call("own_tools.set", draft("link.mjs")), /no such file/);
  }
});

test("a Flow answers the same way, and publishing it again turns it off", async () => {
  const id = "orders-flow";
  await h.call("flows.set", {
    id,
    projectId: h.project,
    name: "Orders",
    enabled: false,
    predicates: [],
    tableKey: "latest",
    action: { kind: "none" },
  });
  const publish = async (graph: FlowGraph, version: number | null, revision: number | null) => {
    const draft = await h.call("flows.draft_save", { flow: id, expectedVersion: version, graph });
    return h.call("flows.publish", {
      flow: id,
      expectedDraftVersion: draft.draftVersion ?? 0,
      expectedPublishedRevision: revision,
      outward: [],
    });
  };
  const first = await publish(FLOW, null, null);
  const flow = h.store.flows.get(id) ?? assert.fail("no flow");
  await h.call("flows.set", { ...flow, enabled: true });
  const { flows } = await h.call("own_tools.list", { agent: h.lead });
  assert.deepEqual(
    flows.map((f) => [f.id, f.inputs, f.effect]),
    [[id, ["number"], "reads"]],
  );
  const { tool } = await h.call("own_tools.set", {
    agent: h.lead,
    tool: { name: "Orders", from: { kind: "flow", flow: id }, inputs: [input], effect: "reads" },
  });
  await allow(tool.slug);
  assert.match(await says("own_orders", { number: "1042" }), /on its way/);
  for (const number of ["2077", "7"]) {
    const answer = await says("own_orders", { number });
    assert.match(answer, /nothing of theirs was found/);
    assert.doesNotMatch(answer, /PRIVATE/);
  }
  const { events } = await h.call("flows.events", { flow: id });
  assert.ok(events.every((e) => e.source === "agent"));

  const changed = structuredClone(FLOW);
  for (const n of changed.nodes) if (n.id === "find") n.label = "Find it";
  await publish(changed, h.store.flowGraphs.get(id).draftVersion, first.publishedRevision);
  assert.equal(await stateOf(tool.slug), "changed");
  assert.match(await says("own_orders", { number: "1042" }), /unknown tool/);
});

test("only the owner makes one or tries one", async () => {
  const tool = { name: "Y", from: { kind: "file", project: h.project, file: "orders.mjs" }, effect: "reads" };
  for (const ctx of [{ agent: { id: h.lead, run_id: "r", thread_id: "t" } }, { channel: { id: "tg" } }] as never[]) {
    await assert.rejects(h.callAs("own_tools.set", { agent: h.lead, tool }, ctx), /owner|person|human/i);
    await assert.rejects(
      h.callAs("attention.try", { agent: h.lead, service: OWN_SERVICE, tool: "orders", args: {} }, ctx),
      /owner|person|human/i,
    );
  }
});
