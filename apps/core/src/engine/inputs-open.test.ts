import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { manualTimers, removeDir, waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore, texts } from "./testkit.ts";

const WIDGET = { name: "w-late", title: "Late", html: "<b>late</b>" };

const llm = scriptedLlm(async (_req, { said, afterTool }) => {
  if (afterTool) return say("Turn done.");
  if (said.includes("it will run without asking")) return callTool("g1", "show_widget", WIDGET);
  if (said.includes("make the late widget")) return callTool("c1", "show_widget", WIDGET);
  if (said.includes("ask me later")) return callTool("q1", "ask_owner", { question: "Which color?" });
  return say("Hi.");
});

let env: Awaited<ReturnType<typeof startCore>>;
let careful = "";
let root = "";

before(async () => {
  // The turn stops waiting almost at once, so what happens after the wait is what these tests see.
  env = await startCore({ llm, inputWaits: { turn: 150, external: 150 } });
  root = fs.mkdtempSync(path.join(os.tmpdir(), "apx-inputs-open-"));
  fs.mkdirSync(path.join(root, ".apx", "agents"), { recursive: true });
  fs.writeFileSync(path.join(root, ".apx", "project.json"), JSON.stringify({ name: "Northwind" }));
  fs.writeFileSync(
    path.join(root, ".apx", "agents", "careful.md"),
    "---\nname: Careful\nrole: tester\nautonomy: ask\n---\n\nYou check things.\n",
  );
  await env.client.call("projects.register", { path: root });
  const { agents } = await env.client.call("agents.list", {});
  careful = agents.find((x) => x.name === "Careful")?.id ?? "";
});
after(async () => {
  await env.core.close();
  await env.cleanup();
  await removeDir(root);
});

const newThread = (agent: string) => env.client.call("threads.create", { kind: "agent", agent_id: agent });

test("an unanswered question stays open after the turn ends, and the late answer wakes the agent", async () => {
  const t = await newThread("superagent");
  await env.client.call("threads.send", { thread: t.id, text: "ask me later" });
  const first = await env.settle(t.id);
  assert.equal(first.runs.at(-1)?.state, "completed");
  assert.match(String(llm.calls.at(-1)?.messages.at(-1)?.content), /The question stays open/);
  const [input] = (await env.client.call("runs.pending", { thread: t.id })).inputs;
  assert.equal(input?.kind, "question");
  // The chat shows it still waits for the owner, though no turn runs.
  assert.equal((await env.client.call("threads.get", { thread: t.id })).thread.state, "input-required");

  await env.client.call("runs.respond", { input: input?.id ?? "", text: "blue" });
  const { runs } = await env.settle(t.id);
  assert.equal(runs.length, 2);
  assert.equal(runs.at(-1)?.state, "completed");
  assert.match(String(llm.calls.at(-1)?.messages.at(-1)?.content), /Which color\?.*Their answer: blue/s);
  assert.equal((await env.client.call("threads.get", { thread: t.id })).thread.state, "idle");
});

test("stopping a chat that only waits on an open question closes it, so it stops waiting", async () => {
  const t = await newThread("superagent");
  await env.client.call("threads.send", { thread: t.id, text: "ask me later" });
  await env.settle(t.id);
  const [input] = (await env.client.call("runs.pending", { thread: t.id })).inputs;
  assert.equal((await env.client.call("threads.get", { thread: t.id })).thread.state, "input-required");

  await env.client.call("threads.cancel", { thread: t.id });
  assert.deepEqual((await env.client.call("runs.pending", { thread: t.id })).inputs, []);
  assert.notEqual((await env.client.call("threads.get", { thread: t.id })).thread.state, "input-required");
  await assert.rejects(env.client.call("runs.respond", { input: input?.id ?? "", text: "blue" }));
});

test("an optional question survives the 15-minute turn wait without blocking its task", async () => {
  const inputTimers = manualTimers();
  let asked = false;
  const model = scriptedLlm((_req, { afterTool, said }) => {
    if (afterTool || asked || !said.includes("Optional question test")) return say("Independent work noted.");
    asked = true;
    return callTool("optional", "ask_owner", { question: "Any preference?", can_continue: true });
  });
  const isolated = await startCore({ llm: model, inputTimers });
  try {
    const task = await isolated.client.call("tasks.create", {
      title: "Optional question test",
      description: "Keep working after asking about an optional preference.",
      assignee: "superagent",
      status: "doing",
    });
    await waitFor(() => inputTimers.pending() > 0, "the question's turn wait");
    const [first] = (await isolated.client.call("runs.pending", {})).inputs;
    assert.ok(first);
    assert.equal(Date.parse(first.expires_at) - Date.parse(first.created_at), 30 * 24 * 60 * 60_000);
    assert.equal(isolated.core.store.tasks.get(task.id)?.awaits_owner, false);
    inputTimers.tick(15 * 60_000);
    await isolated.settle(first.thread_id);
    const step = isolated.core.store.runs.steps(first.run_id).find((s) => s.tool === "ask_owner");
    assert.match(step?.result ?? "", /optional question stays open.*Continue with work/s);
    assert.equal(isolated.core.store.tasks.get(task.id)?.awaits_owner, false);
    assert.equal((await isolated.client.call("threads.get", { thread: first.thread_id })).thread.state, "idle");
    assert.deepEqual(
      (await isolated.client.call("runs.pending", { thread: first.thread_id })).inputs.map((r) => r.id),
      [first.id],
    );
    await isolated.client.call("runs.respond", { input: first.id, text: "Blue" });
    await isolated.settle(first.thread_id);
    const answers = isolated.core.store.runs
      .list(first.thread_id)
      .filter((r) => r.input?.origin.kind === "input_answer");
    assert.equal(answers.length, 1);
    assert.match(answers[0]?.input?.text ?? "", /Any preference\?.*Their answer: Blue/s);
  } finally {
    await isolated.core.close();
    await isolated.cleanup();
  }
});

test("an unanswered confirmation stays open; approving it later runs the call once in a new turn", async () => {
  const t = await newThread(careful);
  await env.client.call("threads.send", { thread: t.id, text: "make the late widget" });
  await env.settle(t.id);
  assert.match(String(llm.calls.at(-1)?.messages.at(-1)?.content), /not run yet: the owner has not answered/);
  assert.ok(!(await env.client.call("surfaces.list", {})).surfaces.some((s) => s.name === "w-late"));
  const [input] = (await env.client.call("runs.pending", { thread: t.id })).inputs;
  assert.equal(input?.kind, "confirm");

  await env.client.call("runs.respond", { input: input?.id ?? "", decision: "approve" });
  const { messages, runs } = await env.settle(t.id);
  assert.equal(runs.length, 2);
  assert.ok((await env.client.call("surfaces.list", {})).surfaces.some((s) => s.name === "w-late"));
  assert.ok(texts(messages).includes("Turn done."));
  assert.deepEqual((await env.client.call("runs.pending", { thread: t.id })).inputs, []);
});
