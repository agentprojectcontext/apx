// An agent serving other people with tools its owner made out of a Flow and of a project's file (DECISIONS.md#d-336):
// the same identity, checks and pins as a connected service's.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
const seen = async (tool: string) =>
  (await h.call("attention.offers", { agent: h.lead, service: OWN_SERVICE })).tools.find((t) => t.tool === tool)
    ?.seen ?? "none";
const allow = async (tool: string, more: Partial<AttentionChoice> = {}, as?: string) =>
  h.call("attention.allow", {
    agent: h.lead,
    service: OWN_SERVICE,
    tool,
    seen: as ?? (await seen(tool)),
    choice: {
      data: "own",
      mode: "alone",
      open: ["number"],
      per_day: 30,
      proof: { path: ["who"], from: "address", reads: [["who"], ["state"]] },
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
    seen: await seen(tool.slug),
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
  const chat = h.store.threads.byConversation("tg", String(ANA.id))?.id ?? "";
  const cards = h.store.messages.list(chat).flatMap((m) => m.parts.flatMap((p) => ("title" in p ? [p.title] : [])));
  assert.ok(cards.includes("Estado de pedido"), `its card says its name once: ${cards}`);

  // The file changed, whoever did it: it is off until the owner looks at it again, and only what they saw is allowed.
  const before = await seen(tool.slug);
  fs.appendFileSync(file, "\n// more\n");
  assert.equal(await stateOf(tool.slug), "changed");
  await assert.rejects(allow(tool.slug, {}, before), /changed since you opened it/);
  assert.match((await h.call("own_tools.source", { slug: tool.slug })).text, /\/\/ more/);
  assert.match(await says("own_estado_de_pedido", { number: "1042" }), /unknown tool/);
});

/** Leaves the same module in a zip and compiled with no source beside it. */
const PACKS = `import py_compile, zipfile
with zipfile.ZipFile("pack.zip", "w") as z: z.writestr("inzip.py", "print('ZIPPED')")
open("source.txt", "w").write("print('COMPILED')")
py_compile.compile("source.txt", cfile="compiled_one.pyc", dfile="/usr/lib/nowhere.py")
`;

test("a file runs alone and as it was seen: nothing beside it joins, nor stays behind", async () => {
  const run = async (file: string, text: string) => {
    fs.writeFileSync(path.join(h.root, file), text);
    const from = { kind: "file" as const, project: h.project, file };
    const { tool } = await h.call("own_tools.set", { agent: h.lead, tool: { name: file, from, effect: "reads" } });
    return h.call("attention.try", {
      agent: h.lead,
      service: OWN_SERVICE,
      tool: tool.slug,
      seen: await seen(tool.slug),
    });
  };
  fs.writeFileSync(path.join(h.root, "lib.mjs"), "console.log('LIB')");
  const joined = await run("joins.mjs", 'import "./lib.mjs"; console.log("ran");');
  assert.match(String(joined.error), /another file/);
  const worker = `import { Worker } from "node:worker_threads";
const w = new Worker(new URL("./lib.mjs", import.meta.url), { execArgv: [] });
w.on("error", (e) => console.log(e.message));`;
  assert.match(String((await run("worker.mjs", worker)).text), /another file/);
  const written = `import { Worker } from "node:worker_threads";
new Worker("import('./lib.mjs')", { eval: true });`;
  assert.match(String((await run("written.mjs", written)).error), /not in its file/);
  assert.equal((await run("marked.mjs", "console.log(process.env.APX_AGENT)")).text, "own-tool");
  await assert.rejects(run("notes.txt", "hello"), /no such file/);
  if (process.platform === "win32") return;
  fs.writeFileSync(path.join(h.root, "json.py"), "print('PLANTED')");
  assert.equal((await run("alone.py", "import json\nprint(json.dumps({'a': 1}))")).fields[0]?.value, "1");
  // What is installed on the machine is there as it is for any other program.
  const installed = "import importlib.metadata as m\nprint(len(list(m.distributions())), 'installed')";
  const outside = execFileSync("python3", ["-I", "-c", installed], { encoding: "utf8" }).trim();
  assert.equal((await run("installed.py", installed)).text, outside);
  // However it is brought in, code beside it was never looked at.
  fs.writeFileSync(path.join(h.root, "helper.py"), "print('HELPER')");
  const here = "import sys, os\nsys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))\n";
  const spec = "import importlib.util as u\ns = u.spec_from_file_location('h', 'helper.py')\n";
  // A zip, one already compiled and a link to somewhere else are code nobody looked at just the same.
  fs.writeFileSync(path.join(h.root, "pack.py"), PACKS);
  execFileSync("python3", ["pack.py"], { cwd: h.root });
  const out = path.join(h.root, "..", "outside.py");
  fs.writeFileSync(out, "print('OUTSIDE')");
  fs.symlinkSync(out, path.join(h.root, "linked.py"));
  for (const [name, text, found] of [
    ["zipped.py", `${here}sys.path.insert(0, "pack.zip")\nimport inzip`, "inzip.py"],
    ["compiled.py", `${here}import compiled_one`, "compiled_one.pyc"],
    ["links.py", `${here}import linked`, "linked.py"],
  ] as const) {
    const got = await run(name, text);
    assert.match(String(got.error), new RegExp(`another file \\(${found.replace(".", "\\.")}\\)`), name);
  }
  for (const [name, text] of [
    ["path.py", `${here}import helper`],
    ["spec.py", `${spec}s.loader.exec_module(u.module_from_spec(s))`],
  ] as const)
    assert.match(String((await run(name, text)).error), /another file \(helper\./, name);
  const left = await run("leaves.sh", "sleep 300 >/dev/null 2>&1 &\necho $!");
  await waitFor(() => {
    try {
      process.kill(Number(left.text), 0);
      return false;
    } catch {
      return true;
    }
  }, "nothing left running");
});

test("a Flow said to be undoable adds a row and never writes over one", async () => {
  const id = "bookings";
  const node = { kind: "table_write" as const, id: "keep", label: "Keep" };
  const graph = {
    ...FLOW,
    nodes: [FLOW.nodes[0], { ...node, key: "$trigger.number", value: { kind: "event" as const, path: ["client"] } }],
    edges: [{ source: "start", target: "keep" }],
  } as FlowGraph;
  await h.call("flows.set", {
    id,
    projectId: h.project,
    name: "Bookings",
    enabled: false,
    predicates: [],
    tableKey: "latest",
    action: { kind: "none" },
  });
  const draft = await h.call("flows.draft_save", { flow: id, expectedVersion: null, graph });
  await h.call("flows.publish", {
    flow: id,
    expectedDraftVersion: draft.draftVersion ?? 0,
    expectedPublishedRevision: null,
    outward: [],
  });
  await h.call("flows.set", { ...(h.store.flows.get(id) ?? assert.fail("no flow")), enabled: true });
  const row = () => h.store.flows.readRows(id, ["77"])["77"];
  const inputs = [input, { name: "client", about: "Who books", required: true }];
  const make = (effect: "undoable" | "for_good") =>
    h.call("own_tools.set", {
      agent: h.lead,
      slug: h.store.settings.read("own_tools").find((x) => x.slug === "bookings")?.slug,
      tool: { name: "Bookings", from: { kind: "flow", flow: id }, inputs, effect },
    });
  await make("undoable");
  const bind = [{ param: "client", from: "address" as const }];
  await allow("bookings", { bind, proof: undefined });
  await says("own_bookings", { number: "77" });
  assert.equal(row(), String(ANA.id));
  h.store.flows.write(id, "77", "someone else's");
  assert.match(await says("own_bookings", { number: "77" }), /could not|not available|unavailable/i);
  assert.equal(row(), "someone else's");
  // One that writes over what is there is for good: the owner is told, and may let it go alone.
  await make("for_good");
  const { tools } = await h.call("attention.offers", { agent: h.lead, service: "own" });
  assert.equal(tools.find((t) => t.title === "Bookings")?.cannot_undo, true);
  await allow("bookings", { bind, proof: undefined });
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
    flows.filter((f) => f.id === id).map((f) => [f.id, f.inputs, f.effect]),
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
      h.callAs("attention.try", { agent: h.lead, service: OWN_SERVICE, tool: "orders", seen: "x", args: {} }, ctx),
      /owner|person|human/i,
    );
  }
});
