import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { Message } from "@apx/protocol";
import { askedSkill, choose } from "../skills/picker.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

/** A fake Ollama: images point one way, golf another; anything else (the bland baseline) a third, each a bit apart. */
function vectorOf(text: string): number[] {
  if (/billing/i.test(text)) return [1, 0, 0, 0];
  if (/invoices|groceries/i.test(text)) return [0.48, 0, 0, -0.88];
  if (/image|imagen|picture|dibujo/i.test(text)) return [1, 0, 0, 0.2];
  if (/golf/i.test(text)) return [0, 1, 0, 0.2];
  return [0.05 * (text.length % 5), 0.05 * (text.length % 3), 1, 0];
}

const ollama = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => {
    raw += c;
  });
  req.on("end", () => {
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [] }));
    const { input } = JSON.parse(raw) as { input: string[] };
    res.end(JSON.stringify({ embeddings: input.map(vectorOf) }));
  });
});

const llm = scriptedLlm(() => say("ok"));
let env: Awaited<ReturnType<typeof startCore>>;

const skill = (name: string, description: string, body: string) =>
  env.client.call("skills.save", {
    name,
    target: "global",
    content: `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`,
  });
const skillsPart = (messages: Message[]) =>
  messages.flatMap((m) => m.parts).find((p): p is Extract<typeof p, { type: "skills" }> => p.type === "skills");

/** The last turn's input as the model read it (other calls, like a chat's title, are skipped). */
const turnInput = () =>
  String(
    llm.calls
      .map((c) => c.messages.at(-1)?.content)
      .filter((c) => String(c).startsWith("[context:"))
      .at(-1),
  );

before(async () => {
  await new Promise<void>((r) => ollama.listen(0, "127.0.0.1", r));
  env = await startCore({ llm });
  await env.client.call("services.set", {
    id: "local",
    service: {
      kind: "embedding",
      dialect: "ollama-embed",
      label: "Ollama",
      base_url: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`,
      enabled: true,
      needs_key: false,
      model: "embeddinggemma",
    },
  });
  await skill("image-gen", "Generate an image from a prompt.", "Call the images service with the prompt.");
  await skill("golf-tee", "Book a golf tee time.", "Open the club's booking page.");
});
after(async () => {
  await env.core.close();
  await new Promise<void>((r) => ollama.close(() => r()));
  await env.cleanup();
});

test("a message that matches a skill gets it named for the agent to load, and the chat shows what was weighed", async () => {
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "creame una imagen de un gato" });
  const { messages } = await env.settle(t.id);
  const input = String(llm.calls.at(-1)?.messages.at(-1)?.content);
  assert.match(input, /\[skills for this message\]/);
  assert.match(input, /These resemble this message by meaning\.\nVery close to it, most likely what it needs:/);
  assert.doesNotMatch(input, /matched/, "a resemblance is never called a match");
  assert.match(input, /- image-gen: Generate an image from a prompt\./);
  assert.match(input, /call load_skill/);
  assert.doesNotMatch(input, /Loaded:|Call the images service/, "a match by meaning never puts the body in");
  assert.doesNotMatch(input, /golf-tee/, "the unrelated skill stays out");
  const part = skillsPart(messages);
  assert.deepEqual(part?.loaded, []);
  assert.deepEqual([...(part?.strong ?? []), ...(part?.hinted ?? [])], ["image-gen"]);
  assert.equal(part?.engine, "local/embeddinggemma");
  assert.equal(part?.scored[0]?.name, "image-gen");
});

test("a near miss needs a topic word, suggests just one description and never loads it", async (t) => {
  t.diagnostic(`Isolated core: ${(await env.client.call("system.health", {})).code_sha}`);
  for (let i = 0; i < 6; i++) await skill(`account-${i}`, `Billing export ${i}.`, "Export reports.");
  await skill("billing", "Billing for overdue invoices.", "Private billing steps.");
  const send = async (text: string) => {
    const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: t.id, text });
    return skillsPart((await env.settle(t.id)).messages);
  };
  const part = await send("Review invoices today");
  assert.deepEqual(part?.hinted, ["billing"]);
  assert.deepEqual(part?.loaded, []);
  assert.deepEqual(part?.strong, []);
  assert.equal(part?.scored.length, 5);
  assert.equal(part?.scored.find((s) => s.name === "billing")?.sim, 0.479);
  assert.match(turnInput(), /billing: Billing for overdue invoices/);
  assert.doesNotMatch(turnInput(), /Private billing steps/);
  assert.deepEqual((await send("Buy groceries today"))?.hinted, []);
  assert.doesNotMatch(turnInput(), /skills for this message/);
});

test("near matches require corroboration and do not displace a regular suggestion", () => {
  const skills = new Map([
    ["copy", { description: "Draft a brief and review the brief before delivery." }],
    ["print", { description: "Print posters." }],
  ]);
  const copy = { name: "copy", sim: 0.37, rel: 2.5 };
  const print = { name: "print", sim: 0.29, rel: 2.4 };
  const hints = (prompt: string, a = copy, b = print) => choose([a, b], prompt, skills).hinted;
  assert.deepEqual(hints("Which brief did we use?"), ["copy"]);
  assert.deepEqual(hints("Which brief did we use?", copy, { ...print, sim: 0.35 }), []);
  assert.deepEqual(hints("Which draft did we use?"), []);
  assert.deepEqual(hints("Review draft", { ...copy, sim: 0.49, rel: 2 }), []);
  assert.deepEqual(hints("Order draft supplies", { ...copy, sim: 0.44, rel: 4 }, { ...print, sim: 0.43 }), []);
  const near = { ...copy, sim: 0.48, rel: 4 };
  assert.deepEqual(hints("Review posters", near, { ...print, sim: 0.47, rel: 3 }), ["copy"]);
  assert.deepEqual(hints("Review posters", near, { ...print, sim: 0.53 }), ["print"]);
});

test("a short continuation can reuse a single suggestion once, never across threads or over a new topic", async () => {
  const follow = async (...texts: string[]) => {
    const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    for (const text of texts) {
      await env.client.call("threads.send", { thread: t.id, text });
      await env.settle(t.id);
    }
    return turnInput();
  };
  const request = "Review invoices today";
  assert.match(await follow(request, "¿Y en alemán?"), /billing: Billing for overdue invoices/);
  assert.match(await follow(request, "Lo mismo en francés"), /billing: Billing for overdue invoices/);
  assert.match(await follow(request, "And in Spanish?"), /billing: Billing for overdue invoices/);
  assert.doesNotMatch(await follow("¿Y en alemán?"), /billing/);
  assert.doesNotMatch(await follow(request, "¿Y en alemán?", "¿Y en inglés?"), /billing/);
  assert.doesNotMatch(await follow(request, "¿Qué hora es en Alemania?"), /billing/);
  assert.doesNotMatch(await follow(request, "¿Y en qué año se fundó?"), /billing/);
  assert.doesNotMatch(await follow(request, "Lo mismo en una imagen"), /billing/);
});

test("automatic mail is not weighed for skills even when its words strongly resemble one", async () => {
  const run = env.core.engine.admit({
    thread_id: "home",
    agent_id: "superagent",
    trigger: "system",
    origin: { kind: "mail", count: 1 },
    text: "creame una imagen de un gato",
  });
  await env.settle("home");
  assert.equal(skillsPart(env.core.store.messages.ofRun("home", run.id)), undefined);
  assert.doesNotMatch(turnInput(), /\[skills for this message\]/);
  assert.ok(
    env.core.store.messages
      .ofRun("home", run.id)
      .some((m) => m.parts.some((p) => p.type === "text" && p.text === "ok")),
  );
});

test("a short message, or the picker turned off, adds nothing", async () => {
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "imagen" });
  assert.equal(skillsPart((await env.settle(t.id)).messages), undefined);

  const s = await env.client.call("memory.settings", {});
  assert.equal(s.embedder, "Ollama · embeddinggemma");
  await env.client.call("memory.set_settings", { mode: s.mode, auto_compact: s.auto_compact, skill_picker: false });
  await env.client.call("threads.send", { thread: t.id, text: "creame una imagen de un gato" });
  const { messages } = await env.settle(t.id);
  assert.equal(skillsPart(messages), undefined);
  const last = String(llm.calls.at(-1)?.messages.at(-1)?.content);
  assert.match(last, /un gato/);
  assert.doesNotMatch(last, /\[skills for this message\]/);
});

test("a skill named with /name goes in whole, picker or not; an unknown name is just text", async () => {
  // The picker is off since the test above: "/" needs no engine.
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "/golf-tee mañana a las 9" });
  const { messages } = await env.settle(t.id);
  const input = turnInput();
  assert.match(input, /Loaded: golf-tee\nOpen the club's booking page/);
  assert.match(input, /\/golf-tee mañana a las 9/, "the owner's words stay as written");
  const part = skillsPart(messages);
  assert.deepEqual(part?.loaded, ["golf-tee"]);
  assert.equal(part?.engine, "");

  await env.client.call("threads.send", { thread: t.id, text: "/nada que ver" });
  await env.settle(t.id);
  assert.match(turnInput(), /\/nada que ver/);
  assert.doesNotMatch(turnInput(), /Loaded:/);
});

test("askedSkill reads only a leading /name that is a skill", () => {
  const list = [{ name: "golf-tee" }, { name: "PDF" }];
  assert.equal(askedSkill("/golf-tee", list)?.name, "golf-tee");
  assert.equal(askedSkill("  /pdf leé esto", list)?.name, "PDF");
  assert.equal(askedSkill("/golf-tee@ApxBot hola", list)?.name, "golf-tee");
  assert.equal(askedSkill("usá /golf-tee", list), undefined);
  assert.equal(askedSkill("/golf-teetime", list), undefined);
});

test("close matches are named, very close ones strongly; unrelated ones never count", () => {
  const s = (name: string, sim: number, rel: number) => ({ name, sim, rel });
  assert.deepEqual(choose([s("a", 0.65, 4), s("b", 0.5, 2.5), s("c", 0.2, 9)].sort((x, y) => y.rel - x.rel)), {
    strong: ["a"],
    hinted: ["b"],
  });
  // Far above its own floor but raw 0.38 or 0.49: not named at all; 0.55 is a suggestion.
  assert.deepEqual(choose([s("a", 0.38, 5), s("b", 0.49, 4)]), { strong: [], hinted: [] });
  assert.deepEqual(choose([s("a", 0.55, 3)]), { strong: [], hinted: ["a"] });
  assert.deepEqual(choose([s("a", 0.6, 1)]), { strong: [], hinted: [] });
});
