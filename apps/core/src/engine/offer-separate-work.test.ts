// The super-agent offers work apart (another agent, a task, a session) the owner did not ask for, as a card in the
// chat; when the owner asked, or said yes to the offer, it goes ahead (D-320).
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksSeparateWork } from "../domain/separate-work.ts";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

test("the owner's words that ask for work apart, in Spanish and English, or naming another agent", () => {
  const asks = (text: string) => asksSeparateWork([text], ["Bruno", "Vera"]);
  for (const text of [
    "delegalo",
    "Que lo haga Bruno",
    "hacelo en paralelo",
    "Hacer una sesión aparte, una tarea aparte, lo que quieras",
    "pasáselo al equipo",
    "make it a task",
    "hand it over to the QA agent",
    "start a session for this",
    "ask vera",
    "run these in parallel",
    "fan it out",
    "start two workers",
    "Consult both helpers",
    "repartilo entre dos ayudantes",
  ])
    assert.equal(asks(text), true, text);
  for (const text of [
    "Matias dice que no funciona enviar videos por flujos. Podes revisarlo y hacerlo andar?",
    "Dale vamos con las pendientes todas",
    "¿Por qué pasó esto?",
    "Exacto",
    "the brunoise is ready",
    "the helpers.ts file is wrong",
  ])
    assert.equal(asks(text), false, text);
});

function core() {
  const llm = scriptedLlm((req, { system, said, afterTool }) => {
    const last = String(req.messages.at(-1)?.content);
    if (system.startsWith("You are Vera")) return say("Checked.");
    if (afterTool && /^not started:/.test(last))
      return callTool("offer", "task_create", {
        title: "Check the ledger totals",
        description: "Recount the monthly totals.",
        goal: "The totals match",
        assignee: "vera",
        propose: true,
      });
    if (afterTool) return say(last);
    if (said.includes("open a task for it"))
      return callTool("t", "task_create", {
        title: "Ledger in a task",
        description: "Recount.",
        goal: "Balanced",
        assignee: "vera",
      });
    if (said.includes("fix it yourself"))
      return callTool("t", "task_create", {
        title: "Ledger on the side",
        description: "Recount.",
        goal: "Balanced",
        assignee: "vera",
      });
    return callTool("d", "delegate", { agent: "vera", task: "check the ledger totals" });
  });
  return llm;
}

test("asked to fix something, the super-agent offers the helper's work as a card instead of delegating", async () => {
  const env = await startCore({ llm: core() });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: "the ledger totals look wrong, check them" });
    await env.settle(chat.id);
    assert.deepEqual(env.core.store.threads.children(chat.id), [], "no helper session was opened");
    const offer = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Check the ledger totals");
    assert.ok(offer?.proposed, "offered, not started");
    assert.equal(offer.assignee, "vera");
    const cards = (await env.client.call("threads.get", { thread: chat.id })).messages.flatMap((m) =>
      m.parts.filter((p) => p.type === "task"),
    );
    assert.deepEqual(cards, [{ type: "task", task_id: offer.id, title: "Check the ledger totals" }]);
    // The card's Accept is the owner's "new session": Vera starts on it.
    await env.client.call("tasks.update", { task: offer.id, proposed: false });
    await waitFor(() => env.core.store.threads.byTask(offer.id).length === 1, "accepted offer starts");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a task for another agent the owner did not ask for becomes an offer; one they asked for starts", async () => {
  const env = await startCore({ llm: core() });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: "the ledger is off, fix it yourself" });
    await env.settle(chat.id);
    const side = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Ledger on the side");
    assert.equal(side?.proposed, true);
    await env.client.call("threads.send", { thread: chat.id, text: "open a task for it" });
    await env.settle(chat.id);
    const asked = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Ledger in a task");
    assert.equal(asked?.proposed, undefined);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("when the owner names the agent, or a routine asks, the super-agent delegates as before", async () => {
  const env = await startCore({ llm: core() });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: "have Vera check the ledger totals" });
    await env.settle(chat.id);
    assert.equal(env.core.store.threads.children(chat.id).length, 1, "Vera's session opened");

    const routine = await env.client.call("routines.set", {
      name: "Ledger check",
      agent: "superagent",
      schedule: { kind: "manual" },
      prompt: "check the ledger totals",
    });
    const run = await env.client.call("routines.run", { routine: routine.id });
    await env.settle(run.thread_id);
    assert.equal(env.core.store.threads.children(run.thread_id).length, 1, "a routine's turn delegates");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
