import assert from "node:assert/strict";
import { test } from "node:test";
import type { Part } from "@apx/protocol";
import { continuationAuthority, legacyContinuationAuthority } from "../domain/continuation-scope.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const START = Date.parse("2026-10-05T10:00:00Z");
const minute = 60_000;
const iso = (delta: number) => new Date(START + delta).toISOString();

async function fixture() {
  let clock = new Date(START);
  const llm = scriptedLlm(() => say("Checked the fridge."));
  const env = await startCore({ llm, clock: () => clock });
  const create = (thread: string, purpose = "Remind me to check the fridge") =>
    env.client.call("continuations.create", {
      thread,
      purpose,
      condition: { kind: "time", at: iso(10 * minute) },
      expires_at: iso(25 * minute),
    });
  const due = () => {
    clock = new Date(START + 10 * minute);
    env.core.scheduler.tick();
  };
  const state = (id: string) => env.core.store.continuations.get(id)?.value.state;
  const notRun = async (thread: string) => {
    const { messages } = await env.client.call("threads.get", { thread });
    return messages
      .flatMap((m) => m.parts)
      .filter((p): p is Extract<Part, { type: "notice" }> => p.type === "notice" && p.code === "continuation.notRun");
  };
  const close = async () => {
    await env.core.close();
    await env.cleanup();
  };
  return { ...env, llm, create, due, state, notRun, close };
}

test("a follow-up still runs after the agent's model, prompt or personality changes", async () => {
  const f = await fixture();
  try {
    const item = await f.create(HOME_THREAD_ID);
    const saved = f.core.store.continuations.get(item.id)?.authority;
    await f.client.call("agents.update", { agent: "superagent", model_choice: { router: true } });
    assert.equal(continuationAuthority(f.core.store, HOME_THREAD_ID, "superagent"), saved, "a model change keeps it");
    await f.client.call("agents.update", { agent: "superagent", model_choice: null });
    await f.client.call("agents.update", {
      agent: "superagent",
      prompt: "Answer in one line.",
      personality: "dry",
    });
    f.due();
    await waitFor(() => f.state(item.id) !== "pending", "admitted");
    assert.notEqual(f.state(item.id), "blocked");
    await f.settle(HOME_THREAD_ID);
    assert.equal(f.state(item.id), "completed");
    assert.equal((await f.notRun(HOME_THREAD_ID)).length, 0);
  } finally {
    await f.close();
  }
});

test("an autonomy change blocks the follow-up and a line at the bottom of the chat says it did not run", async () => {
  const f = await fixture();
  try {
    const item = await f.create(HOME_THREAD_ID);
    await f.client.call("agents.update", { agent: "superagent", autonomy: "manual" });
    f.due();
    assert.equal(f.state(item.id), "blocked");
    assert.equal(f.llm.calls.length, 0);
    const { messages } = await f.client.call("threads.get", { thread: HOME_THREAD_ID });
    const last = messages.at(-1)?.parts[0];
    assert.equal(last?.type === "notice" && last.code, "continuation.notRun", "the note is the newest message");
    assert.equal(last?.type === "notice" && last.vars?.purpose, item.purpose);
  } finally {
    await f.close();
  }
});

test("a project autonomy or chat write change still blocks the follow-up", async () => {
  for (const change of ["project", "write"] as const) {
    await using dir = tempDir("apx-followup-fingerprint-");
    const f = await fixture();
    try {
      const { project } = await f.client.call("projects.register", { path: dir.path, init: true });
      const thread = await f.client.call("threads.create", {
        kind: "code",
        agent_id: "superagent",
        project_id: project.id,
        cwd: dir.path,
        write: "ask",
      });
      const item = await f.create(thread.id);
      if (change === "project") await f.client.call("projects.update", { project: project.id, autonomy: "total" });
      else await f.client.call("threads.update", { thread: thread.id, write: "auto" });
      f.due();
      assert.equal(f.state(item.id), "blocked", change);
      assert.equal((await f.notRun(thread.id)).length, 1, change);
      assert.equal(f.llm.calls.length, 0, change);
    } finally {
      await f.close();
    }
  }
});

test("a follow-up saved under the whole-agent fingerprint is stamped anew and runs", async () => {
  const f = await fixture();
  try {
    const item = await f.create(HOME_THREAD_ID);
    const legacy = legacyContinuationAuthority(f.core.store, HOME_THREAD_ID, "superagent");
    assert.ok(legacy);
    f.core.store.continuations.restamp(item.id, legacy);
    f.due();
    await waitFor(() => f.state(item.id) !== "pending", "admitted");
    assert.notEqual(f.state(item.id), "blocked");
    assert.notEqual(f.core.store.continuations.get(item.id)?.authority, legacy);
    await f.settle(HOME_THREAD_ID);
  } finally {
    await f.close();
  }
});
