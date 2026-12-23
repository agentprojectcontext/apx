// An agent's task the owner did not ask for in that turn is a proposal: it waits until the owner accepts it, on the
// board or by saying yes in chat. The owner's request, a routine and a Flow still make tasks that start (D-322), and so
// does a helper carrying on the owner's order; a helper a routine asked proposes (D-322).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLog } from "../log.ts";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const create = (title: string) =>
  callTool("make", "task_create", {
    title,
    goal: "The totals match the bank statement",
    description: "Recount the monthly totals.",
    assignee: "scout",
  });

/** A routine whose turn asks Vera, who finds work: no owner's order up that chain. */
async function routineAsksVera(
  env: Awaited<ReturnType<typeof startCore>>,
  prompt = "routine asks vera",
): Promise<string> {
  const routine = await env.client.call("routines.set", {
    name: "Nightly check",
    agent: "superagent",
    schedule: { kind: "manual" },
    prompt,
  });
  const run = await env.client.call("routines.run", { routine: routine.id });
  await env.settle(run.thread_id);
  return run.thread_id;
}

function script() {
  let accept = "";
  const llm = scriptedLlm((req, { system, said, afterTool }) => {
    const last = String(req.messages.at(-1)?.content);
    if (system.startsWith("You are Scout")) return say("Recounted.");
    if (system.startsWith("You are Vera") && said.includes("Recount the ledger"))
      return afterTool ? say(last) : create("Recount found while working");
    if (system.startsWith("You are Vera") && said.includes("find unassigned"))
      return afterTool
        ? say(last)
        : callTool("make", "task_create", { title: "Recount nobody holds", description: "Recount the totals." });
    if (system.startsWith("You are Vera")) return afterTool ? say(last) : create("Recount from a helper");
    if (said.includes("routine asks vera") || said.includes("ask vera"))
      return afterTool
        ? say(last)
        : callTool("ask", "delegate", { agent: "vera", task: said.includes("unassigned") ? "find unassigned" : "x" });
    if (said.includes("make it a task")) return afterTool ? say(last) : create("Recount the owner asked for");
    if (said.includes("yes, go ahead"))
      return afterTool ? say(last) : callTool("ok", "task_update", { task: accept, accept: true });
    if (said.includes("routine work")) return afterTool ? say(last) : create("Recount from a routine");
    return say("Hello.");
  });
  return { llm, acceptNext: (id: string) => (accept = id) };
}

test("a helper's task_create in a delegation the owner ordered starts, as their own", async () => {
  const { llm } = script();
  const env = await startCore({ llm });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: "ask vera" });
    await env.settle(chat.id);
    const made = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount from a helper");
    assert.ok(made);
    assert.equal(made.proposed, undefined, "the owner's order reached Vera through the delegation");
    await waitFor(() => env.core.store.threads.byTask(made.id).length === 1, "relayed task starts");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a helper's task_create a routine's delegation led to is a proposal; the owner accepting it on the board starts it", async () => {
  const { llm } = script();
  const env = await startCore({ llm });
  try {
    await routineAsksVera(env);
    const proposal = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount from a helper");
    assert.ok(proposal);
    assert.equal(proposal.proposed, true);
    assert.equal(proposal.proposed_by, "vera");
    assert.deepEqual(env.core.store.threads.byTask(proposal.id), [], "a proposal starts no session");
    const told = llm.calls
      .flatMap((c) => c.messages)
      .find((m) => m.role === "tool" && /proposed task_/.test(String(m.content)));
    assert.match(String(told?.content), /it starts when the owner accepts it/);

    await env.client.call("tasks.update", { task: proposal.id, proposed: false });
    await waitFor(() => env.core.store.threads.byTask(proposal.id).length === 1, "accepted task starts");
    assert.equal(env.core.store.tasks.get(proposal.id)?.proposed, undefined);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a task the owner asks for in the turn starts; a proposal starts when the owner says yes in chat", async () => {
  const { llm, acceptNext } = script();
  const env = await startCore({ llm });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: "make it a task" });
    await env.settle(chat.id);
    const asked = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount the owner asked for");
    assert.ok(asked);
    assert.equal(asked.proposed, undefined, "the owner asked for it in this turn");
    await waitFor(() => env.core.store.threads.byTask(asked.id).length === 1, "asked task starts");

    // A proposal made in a turn the owner did not start: their agent may not accept it on its own.
    const routineChat = await routineAsksVera(env);
    const proposal = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount from a helper");
    assert.ok(proposal?.proposed);
    const vera = env.core.store.threads.children(routineChat)[0] ?? "";
    const helperRun = env.core.store.runs.list(vera)[0];
    assert.ok(helperRun);
    const refused = await env.core.dispatch(
      "tasks.update",
      { task: proposal.id, proposed: false },
      {
        transport: "internal",
        role: "operator",
        actor: "agent",
        session: undefined,
        log: createLog("test", true),
        agent: { id: "vera", thread_id: vera, run_id: helperRun.id },
      },
      "agent-accept",
    );
    assert.equal(refused.ok, false, "an agent's own turn cannot accept a proposal");
    assert.match(JSON.stringify(refused), /only the owner accepts a proposed task/);
    assert.equal(env.core.store.tasks.get(proposal.id)?.proposed, true);

    // Offered elsewhere, not here: a yes in this chat first brings its card, and the yes to that card accepts it.
    acceptNext(proposal.id);
    await env.client.call("threads.send", { thread: chat.id, text: "yes, go ahead" });
    await env.settle(chat.id);
    assert.equal(env.core.store.tasks.get(proposal.id)?.proposed, true, "no card of it was in this chat");
    await env.client.call("threads.send", { thread: chat.id, text: "yes, go ahead" });
    await env.settle(chat.id);
    assert.equal(env.core.store.tasks.get(proposal.id)?.proposed, undefined, "the owner's yes accepted it");
    await waitFor(() => env.core.store.threads.byTask(proposal.id).length === 1, "accepted task starts");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a routine the owner set up creates tasks that start, as their standing request", async () => {
  const { llm } = script();
  const env = await startCore({ llm });
  try {
    const routine = await env.client.call("routines.set", {
      name: "Monthly recount",
      agent: "superagent",
      schedule: { kind: "manual" },
      prompt: "routine work",
    });
    const run = await env.client.call("routines.run", { routine: routine.id });
    await env.settle(run.thread_id);
    const made = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount from a routine");
    assert.ok(made);
    assert.equal(made.proposed, undefined);
    await waitFor(() => env.core.store.threads.byTask(made.id).length === 1, "routine task starts");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a task the agent creates while working one the owner gave is a proposal", async () => {
  const { llm } = script();
  const env = await startCore({ llm });
  try {
    const given = await env.client.call("tasks.create", {
      title: "Ledger",
      description: "Recount the ledger.",
      goal: "The ledger balances",
      assignee: "vera",
    });
    await waitFor(
      () => env.core.store.tasks.list({ limit: 50 }).some((t) => t.title === "Recount found while working"),
      "Vera's task",
    );
    const found = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount found while working");
    assert.equal(found?.proposed, true, "working the owner's task is not the owner asking for another");
    assert.notEqual(found?.id, given.id);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a proposal shows in the chat it was proposed in, as a card; a task that starts does not", async () => {
  const llm = scriptedLlm((req, { said, afterTool }) => {
    const last = String(req.messages.at(-1)?.content);
    if (afterTool) return say(last);
    if (said.includes("propose it"))
      return callTool("p", "task_create", { title: "Recount proposed in chat", propose: true });
    return create("Recount the owner asked for");
  });
  const env = await startCore({ llm });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const cards = async () =>
      (await env.client.call("threads.get", { thread: chat.id })).messages.flatMap((m) =>
        m.parts.filter((p) => p.type === "task"),
      );
    await env.client.call("threads.send", { thread: chat.id, text: "make it a task" });
    await env.settle(chat.id);
    assert.deepEqual(await cards(), []);
    await env.client.call("threads.send", { thread: chat.id, text: "propose it" });
    await env.settle(chat.id);
    const proposal = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount proposed in chat");
    assert.ok(proposal?.proposed);
    assert.deepEqual(await cards(), [{ type: "task", task_id: proposal.id, title: "Recount proposed in chat" }]);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("accepting a proposal nobody holds names who does it, and it starts with them (D-319)", async () => {
  const { llm } = script();
  const env = await startCore({ llm });
  try {
    await routineAsksVera(env, "routine asks vera, unassigned");
    const proposal = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === "Recount nobody holds");
    assert.ok(proposal?.proposed);
    assert.equal(proposal.assignee, undefined);
    await env.client.call("tasks.update", { task: proposal.id, proposed: false, assignee: "vera" });
    const accepted = await env.client.call("tasks.get", { task: proposal.id });
    assert.equal(accepted.task.assignee, "vera", "the board and the phone show who has it");
    await waitFor(() => env.core.store.threads.byTask(proposal.id).length === 1, "accepted task starts");
    assert.deepEqual(env.core.store.threads.byTask(proposal.id)[0]?.agent_ids, ["vera"]);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
