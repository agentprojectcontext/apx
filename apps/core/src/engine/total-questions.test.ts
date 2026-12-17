// Total delegates the work's own choices: the agent is told not to ask them, and a question it still asks reaches the
// owner as written, with no helper model answering for them. See DECISIONS.md#d-294
import assert from "node:assert/strict";
import { test } from "node:test";
import { Autonomy } from "@apx/protocol";
import { modeBlock } from "./context.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const DELEGATED = /Never ask to continue or confirm\. Pick reversible technical details; say which\./;
// What was asked for is done: only money, sending, deleting or accounts the owner did not ask for are a question.
const OWNERS =
  /ask_owner, one line, only missing facts, taste, or, if unasked: money, speaking as them, deleting, accounts\./;
const SHARED = /A choice only the owner can make .*: ask_owner with the action you propose/;

test("only an agent on Total is told to decide the work's details itself and to ask just what is the owner's", async () => {
  const llm = scriptedLlm(() => say("ok"));
  const env = await startCore({ llm });
  try {
    await env.client.call("agents.create", { slug: "clerk", name: "Clerk" });
    for (const mode of Autonomy.options) {
      await env.client.call("agents.update", { agent: "clerk", autonomy: mode });
      const t = await env.client.call("threads.create", { kind: "loose", agent_id: "clerk" });
      await env.client.call("threads.send", { thread: t.id, text: `mode ${mode}` });
      await env.settle(t.id);
      const call = llm.calls.findLast((c) => String(c.messages.at(-1)?.content).includes(`mode ${mode}`));
      const system = String(call?.messages.find((m) => m.role === "system")?.content);
      // Both places a mode's text is told: the chat's system prompt, and a turn's input when the mode changed.
      for (const [where, text] of [
        ["system prompt", system],
        ["turn input", modeBlock(mode)],
      ] as const) {
        if (mode === "total") {
          assert.match(text, DELEGATED, `${mode}, ${where}`);
          assert.match(text, OWNERS, `${mode}, ${where}`);
          assert.doesNotMatch(text, SHARED, `${mode}, ${where}`);
        } else {
          assert.doesNotMatch(text, DELEGATED, `${mode}, ${where}`);
          assert.doesNotMatch(text, OWNERS, `${mode}, ${where}`);
          assert.match(text, SHARED, `${mode}, ${where}`);
        }
      }
    }
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("Total's rule on questions costs the prompt no more than the rule it replaces", () => {
  // A mode's block is its own line, then the rule on asking: every other mode shares one rule.
  const rule = (mode: Autonomy) => modeBlock(mode).slice(modeBlock(mode).indexOf(". ") + 2);
  assert.equal(rule("manual"), rule("plan"), "the shared rule is what follows a mode's own line");
  assert.ok(rule("total").startsWith("Never ask"), "and so is Total's");
  assert.ok(
    rule("total").length <= rule("manual").length,
    `${rule("total").length} chars, the shared rule is ${rule("manual").length}`,
  );
});

const QUESTION = "Which client is this report for?";
for (const helper of [true, false]) {
  test(`a question asked on Total reaches the owner as written, ${helper ? "with" : "without"} a helper model`, async () => {
    const systems: string[] = [];
    const llm = scriptedLlm((_req, { system, afterTool }) => {
      systems.push(system);
      if (afterTool) return say("Waiting for your answer.");
      if (!system.includes("You are")) return say("Report");
      return callTool("client", "ask_owner", { question: QUESTION, options: ["Acme", "Northwind"] });
    });
    const env = await startCore({ aux: helper, inputWaits: { turn: 1, external: 1 }, llm });
    try {
      await env.client.call("agents.update", { agent: "superagent", autonomy: "total" });
      const thread = await env.client.call("threads.create", { kind: "agent", agent_id: "superagent" });
      await env.client.call("threads.send", { thread: thread.id, text: "Prepare the report in Markdown." });
      const { messages } = await env.settle(thread.id);
      const { inputs } = await env.client.call("runs.pending", { thread: thread.id });
      assert.equal(inputs.length, 1);
      assert.equal(inputs[0]?.kind, "question");
      assert.equal(inputs[0]?.prompt, QUESTION, "nothing is added to the agent's question");
      assert.deepEqual(inputs[0]?.options, ["Acme", "Northwind"]);
      assert.deepEqual(env.core.store.autoDecisions.page({ limit: 10 }).decisions, [], "a question is no decision");
      assert.equal(
        messages.flatMap((m) => m.parts).some((p) => p.type === "tool" && p.auto_decision),
        false,
      );
      assert.equal(
        systems.some((s) => /question/i.test(s) && !s.includes("You are")),
        false,
        "no other model is asked about the question",
      );
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}
