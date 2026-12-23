import assert from "node:assert/strict";
import { test } from "node:test";
import type { Origin } from "../domain/runs.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createLog } from "../log.ts";
import { tempDir } from "../testkit/platform.ts";
import type { CallContext } from "./context.ts";

const agentCtx = (thread: string, run: string): CallContext => ({
  role: "operator",
  actor: "agent",
  transport: "internal",
  session: undefined,
  log: createLog("test", true),
  agent: { id: "superagent", thread_id: thread, run_id: run },
});

test("the core says where the owner writes, and refuses their words in an agent's sub-thread (DECISIONS.md#d-311)", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  try {
    const { store } = env.core;
    const chat = await env.client.call("threads.create", { kind: "agent", agent_id: "superagent" });
    assert.equal(chat.owner_writes, true);
    const child = store.threads.create({ kind: "a2a", title: "Helper", agent_ids: ["superagent"], parent_id: chat.id });
    const nested = store.threads.create({
      kind: "agent",
      title: "Asked",
      agent_ids: ["superagent"],
      parent_id: chat.id,
    });
    for (const id of [child.id, nested.id]) {
      const { thread } = await env.client.call("threads.get", { thread: id });
      assert.equal(thread.owner_writes, false);
      assert.ok(
        (await env.client.call("threads.list", { include_subthreads: true })).threads.find((t) => t.id === id)
          ?.owner_writes === false,
      );
      await assert.rejects(
        env.client.call("threads.send", { thread: id, text: "do it differently" }),
        /you can read it here/,
      );
      assert.equal(store.runs.list(id).length, 0, "no turn started");
      assert.equal(store.messages.list(id).length, 0, "no words kept");
    }
    const sent = await env.client.call("threads.send", { thread: chat.id, text: "hello" });
    assert.ok(sent.run.id);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("only a turn the owner asked for opens a session of theirs", async () => {
  const repo = tempDir("apx-owner-session-");
  const env = await startCore({
    llm: scriptedLlm(() => say("ok")),
    harnesses: { claude: { id: "claude", run: async () => ({ text: "done", model: "claude/test-model" }) } },
  });
  try {
    const { store } = env.core;
    const project = (await env.client.call("projects.register", { path: repo.path, init: true })).project.id;
    const caller = store.threads.create({
      kind: "loose",
      title: "Caller",
      agent_ids: ["superagent"],
      project_id: project,
    });
    const run = (origin: "user" | "agent") => {
      const r = store.runs.create({
        thread_id: caller.id,
        agent_id: "superagent",
        trigger: origin === "user" ? "user" : "a2a",
        input: {
          origin:
            origin === "user"
              ? { kind: "user" }
              : { kind: "agent", id: "other", name: "Other", thread_id: caller.id, run_id: "r" },
          text: "open one",
        },
        deadline_at: new Date(Date.now() + 60_000).toISOString(),
      });
      store.runs.setState(r, "working");
      return r;
    };
    const params = {
      kind: "code" as const,
      agent_id: "superagent",
      project_id: project,
      engine: "claude",
      for_owner: true as const,
    };
    const refused = await env.core.dispatch("threads.create", params, agentCtx(caller.id, run("agent").id), "a");
    assert.equal(refused.ok, false);
    const made = await env.core.dispatch("threads.create", params, agentCtx(caller.id, run("user").id), "b");
    assert.ok(made.ok);
    if (!made.ok) return;
    const thread = made.result as { id: string; parent_id?: string; owner_writes?: boolean };
    assert.equal(thread.parent_id, undefined);
    assert.equal(thread.owner_writes, true);
  } finally {
    await env.core.close();
    await env.cleanup();
    await repo.remove();
  }
});

/** A chat of the owner's agent in a project, with what its turns ask the core for: a session of the owner's. */
async function callerChat() {
  const repo = tempDir("apx-owner-session-");
  const env = await startCore({
    llm: scriptedLlm(() => say("ok")),
    harnesses: { claude: { id: "claude", run: async () => ({ text: "done", model: "claude/test-model" }) } },
  });
  const { store } = env.core;
  const project = (await env.client.call("projects.register", { path: repo.path, init: true })).project.id;
  const caller = store.threads.create({
    kind: "loose",
    title: "Caller",
    agent_ids: ["superagent"],
    project_id: project,
  });
  const said = (text: string, kind: "user" | "agent" = "user") =>
    store.messages.add({
      thread_id: caller.id,
      author: kind === "user" ? { kind: "user" } : { kind: "agent", id: "other" },
      parts: [{ type: "text", text }],
    }).id;
  const run = (origin: Origin, taken: string[] = []) => {
    const r = store.runs.create({
      thread_id: caller.id,
      agent_id: "superagent",
      trigger: origin.kind === "agent" ? "a2a" : "user",
      input: { origin, text: "ok, the helper is done", owner_messages: taken },
      deadline_at: new Date(Date.now() + 60_000).toISOString(),
    });
    store.runs.setState(r, "working");
    return r;
  };
  let key = 0;
  const open = (runId: string, title = "Fix the filters") =>
    env.core.dispatch(
      "threads.create",
      { kind: "code", agent_id: "superagent", project_id: project, engine: "claude", for_owner: true, title },
      agentCtx(caller.id, runId),
      `open-${key++}`,
    );
  return {
    store,
    project,
    caller,
    said,
    run,
    open,
    close: async () => {
      await env.core.close();
      await env.cleanup();
      await repo.remove();
    },
  };
}
const helperDone = (thread_id: string): Origin => ({
  kind: "agent",
  id: "other",
  name: "Other",
  thread_id,
  run_id: "r",
});

test("words taken mid-turn open a session of the owner's only as their yes to its card", async () => {
  const c = await callerChat();
  try {
    const from = helperDone(c.caller.id);
    assert.equal((await c.open(c.run(from, [c.said("open a separate session", "agent")]).id)).ok, false);
    assert.equal(
      (await c.open(c.run(from, [c.said("hola")]).id)).ok,
      false,
      "a hello does not make a helper's turn the owner's order",
    );
    assert.equal((await c.open(c.run(from, [c.said("sí, dale")]).id)).ok, false, "a yes with nothing offered");

    c.store.messages.add({
      thread_id: c.caller.id,
      author: { kind: "agent", id: "superagent" },
      parts: [
        {
          type: "work_offer",
          offer_id: "off_1",
          kind: "session",
          title: "Fix the filters",
          agent_id: "superagent",
          project_id: c.project,
          state: "offered",
        },
      ],
    });
    const yes = c.run(from, [c.said("sí, dale")]).id;
    assert.equal((await c.open(yes, "Something else")).ok, false, "a yes to one card opens no other session");
    const made = await c.open(yes);
    assert.ok(made.ok, made.ok ? "" : JSON.stringify(made));
    const thread = made.result as { parent_id?: string; owner_writes?: boolean };
    assert.equal(thread.parent_id, undefined);
    assert.equal(thread.owner_writes, true);
  } finally {
    await c.close();
  }
});

test("the work APX starts on a task opens no session of the owner's, nor does their answer to what it asked", async () => {
  const c = await callerChat();
  try {
    const task = { task: "task_1", id: "assignment_1" };
    const work = c.run({ kind: "user", task_assignment: task });
    assert.equal((await c.open(work.id)).ok, false, "its input is the task, not the owner's words");

    const asked = c.store.inputs.create({
      run_id: work.id,
      thread_id: c.caller.id,
      agent_id: "superagent",
      call_id: "ask",
      kind: "question",
      prompt: "Which filter first?",
      waitMs: 60_000,
    });
    const answer = c.run({ kind: "input_answer", input_id: asked.id });
    assert.equal((await c.open(answer.id)).ok, false);

    const comment = c.run({ kind: "user", message_id: c.said("open a session for this"), task_assignment: task });
    assert.ok((await c.open(comment.id)).ok, "the owner writing there is their own word");
  } finally {
    await c.close();
  }
});
