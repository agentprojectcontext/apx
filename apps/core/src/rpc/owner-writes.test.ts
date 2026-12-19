import assert from "node:assert/strict";
import { test } from "node:test";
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

test("the owner's words taken mid-turn open their session", async () => {
  const repo = tempDir("apx-owner-session-midturn-");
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
    const said = (kind: "user" | "agent") =>
      store.messages.add({
        thread_id: caller.id,
        author: kind === "user" ? { kind: "user" } : { kind: "agent", id: "other" },
        parts: [{ type: "text", text: "open a separate session" }],
      }).id;
    // A delegation's result, not the owner's turn, that took a message while it worked.
    const run = (taken: string) => {
      const r = store.runs.create({
        thread_id: caller.id,
        agent_id: "superagent",
        trigger: "a2a",
        input: {
          origin: { kind: "agent", id: "other", name: "Other", thread_id: caller.id, run_id: "r" },
          text: "the helper is done",
          owner_messages: [taken],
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
    const refused = await env.core.dispatch("threads.create", params, agentCtx(caller.id, run(said("agent")).id), "a");
    assert.equal(refused.ok, false, "another agent's words are not the owner's");
    const made = await env.core.dispatch("threads.create", params, agentCtx(caller.id, run(said("user")).id), "b");
    assert.ok(made.ok, made.ok ? "" : JSON.stringify(made));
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
