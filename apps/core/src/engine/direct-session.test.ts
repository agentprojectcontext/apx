// An engine's own session works as that engine does on its own: a few lines of APX's beside its prompt, and only APX's
// tools it has none of (DECISIONS.md#d-313).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Harness, TurnIO } from "../harness/index.ts";
import { tempDir } from "../testkit/platform.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

/**
 * What an engine session adds to the engine's own prompt and tools, in characters, on a fresh install with an owner
 * name and a project. Before D-313 a session got 25 of APX's tools (15,449 chars) and Claude Code a line steering it
 * to APX's plan; rules/PROMPT_SIZE.md keeps the numbers.
 */
const BUDGET = { system: 600, tools: 5_200 };

const seen: Partial<Record<string, TurnIO>> = {};
const engine = (id: "claude" | "codex"): Harness => ({
  id,
  async run(io) {
    seen[id] = io;
    const delegated = await io.execute(`${io.run.id}-x1`, "delegate", { to: "superagent", task: "do it" });
    const task = await io.execute(`${io.run.id}-x2`, "task_create", {
      title: "Later",
      goal: "Done later",
      description: "Do it later.",
      assignee: "superagent",
    });
    return { text: `delegate ok=${delegated.ok} task ok=${task.ok}`, model: `${id}/m`, sessionId: `${id}-session` };
  },
});

let env: Awaited<ReturnType<typeof startCore>>;
const repo = tempDir("apx-direct-session-");
let project = "";
before(async () => {
  env = await startCore({
    llm: scriptedLlm(() => say("native")),
    harnesses: { claude: engine("claude"), codex: engine("codex") },
  });
  await env.client.call("owner.set", { name: "Ada" });
  project = (await env.client.call("projects.register", { path: repo.path, init: true })).project.id;
});
after(async () => {
  await env.core.close();
  await env.cleanup();
  await repo.remove();
});

async function sessionTurn(id: "claude" | "codex") {
  const t = await env.client.call("threads.create", {
    kind: "code",
    agent_id: "superagent",
    project_id: project,
    engine: id,
  });
  await env.client.call("threads.send", { thread: t.id, text: "hola" });
  const done = await env.settle(t.id);
  const io = seen[id];
  assert.ok(io, `${id} ran`);
  return { io, done };
}

for (const id of ["claude", "codex"] as const)
  test(`a ${id} session gets who the owner is and only APX's tools it has none of`, async (t) => {
    const { io, done } = await sessionTurn(id);
    const names = io.tools.map((s) => s.function.name).sort();
    assert.deepEqual(names, [
      "ask_owner",
      "continue_session",
      "list_sessions",
      "notify_owner",
      "recall",
      "remember",
      "send_file",
    ]);
    for (const own of [
      "plan",
      "delegate",
      "search_chats",
      "read_chat",
      "task_list",
      "shell",
      "file_read",
      "tool_search",
    ])
      assert.ok(!names.includes(own), `${own} is the engine's own work`);
    assert.match(io.system, /running inside APX/);
    assert.match(io.system, /the owner is Ada/);
    assert.match(io.system, /in their project /);
    assert.match(io.system, /Answer in Spanish/);
    // A tool it is not offered is refused when called by name: it neither hands work on nor opens a task.
    assert.equal(done.messages.at(-1)?.parts.find((p) => p.type === "text")?.text, "delegate ok=false task ok=false");
    assert.equal((await env.client.call("tasks.list", {})).tasks.length, 0);
    const size = { system: io.system.length, tools: JSON.stringify(io.tools).length };
    assert.ok(size.system <= BUDGET.system, `system: ${size.system} chars, budget ${BUDGET.system}`);
    assert.ok(size.tools <= BUDGET.tools, `tools: ${size.tools} chars, budget ${BUDGET.tools}`);
    t.diagnostic(`${id}: system ${size.system} chars, tools ${size.tools} chars (${names.length})`);
  });
