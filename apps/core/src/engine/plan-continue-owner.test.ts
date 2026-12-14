// The owner's own turn that wrote the chat's plan and stopped with steps left, asking nothing, goes on once
// (DECISIONS.md#d-315).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunRecord } from "../domain/runs.ts";
import { waitFor } from "../testkit/platform.ts";
import type { AdmitFn } from "./engine.ts";
import { continuePlan } from "./plan-continue.ts";
import { callTool, type Script, say, scriptedLlm, startCore } from "./testkit.ts";

const ASK = "The Mac restarted and the keep-awake app did not turn on by itself.";
const FOLLOW = "your plan in this chat has steps left and your last turn ended without finishing";
const PLAN = "- [x] Check why\n- [ ] Open it at login\n- [ ] Verify";

/** The owner's turn writes a plan, then answers `answer`; the follow-up turn does what `onFollow` says. */
function script(answer: string, onFollow: Script = () => say("Opened at login and verified.")): Script {
  return async (req, ctx) => {
    if (ctx.said.includes(FOLLOW)) return onFollow(req, ctx);
    if (ctx.said.includes(ASK)) return ctx.afterTool ? say(answer) : callTool("p0", "plan", { steps: PLAN });
    return say("ok");
  };
}

async function ownerTurn(s: Script, plain = true) {
  const env = await startCore({ llm: scriptedLlm(s) });
  const chat = (await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" })).id;
  const sent = await env.client.call("threads.send", { thread: chat, text: ASK });
  if (plain) await env.settle(chat, 20_000);
  const runs = () => env.core.store.runs.list(chat, 20);
  const follows = () => runs().filter((r) => r.input?.origin.kind === "plan_continue");
  const close = async () => {
    await env.core.close();
    await env.cleanup();
  };
  return { env, chat, sent: sent.run.id, runs, follows, close };
}

test("an owner's turn that stopped with its plan open goes on exactly once, as the owner's follow-up", async () => {
  // The follow-up also stops with steps left: it must not chain into another.
  const t = await ownerTurn(script("It is not set up yet.", () => say("Still checking the login items.")));
  try {
    await waitFor(() => t.follows().some((r) => r.ended_at), "the plan went on", { ms: 20_000 });
    await t.env.settle(t.chat, 20_000);
    assert.equal(t.follows().length, 1);
    const origin = t.follows()[0]?.input?.origin;
    assert.deepEqual(origin, { kind: "plan_continue", from_run: t.sent, after: "owner" });
    assert.equal(t.runs().length, 2);
  } finally {
    await t.close();
  }
});

test("an owner's turn that asks the owner, or finished its plan, gets no follow-up", async () => {
  const finished: Script = async (req) => {
    const tools = req.messages.filter((m) => m.role === "tool").length;
    if (tools === 0) return callTool("p0", "plan", { steps: PLAN });
    if (tools === 1) return callTool("p1", "plan", { steps: "- [x] Check why\n- [x] Open it at login\n- [x] Verify" });
    return say("Done: it opens at login now.");
  };
  for (const s of [script("It is not set up yet. Shall I add it to your login items?"), finished]) {
    const t = await ownerTurn(s);
    try {
      assert.equal(t.follows().length, 0);
      assert.equal(t.runs().length, 1);
    } finally {
      await t.close();
    }
  }
});

test("the owner writing again before the turn ends takes the place of the follow-up", async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const t = await ownerTurn(async (req, ctx) => {
    if (ctx.said.includes(ASK) && ctx.afterTool) {
      await gate;
      return say("It is not set up yet.");
    }
    return script("unused")(req, ctx);
  }, false);
  try {
    await waitFor(() => t.env.core.store.runs.steps(t.sent).length > 0, "the plan was written", { ms: 20_000 });
    await t.env.client.call("threads.send", { thread: t.chat, text: "Never mind, I turned it on." });
    release();
    await waitFor(() => t.runs().length === 2 && t.runs().every((r) => r.ended_at), "both turns ended", {
      ms: 20_000,
    });
    assert.equal(t.follows().length, 0);
  } finally {
    await t.close();
  }
});

test("an engine session's turn and a tripped chat get no follow-up; a follow-up never earns another", async () => {
  const t = await ownerTurn(script("It is not set up yet.", () => say("Still checking.")));
  try {
    await waitFor(() => t.follows().some((r) => r.ended_at), "the plan went on", { ms: 20_000 });
    await t.env.settle(t.chat, 20_000);
    const store = t.env.core.store;
    const owner = store.runs.get(t.sent) as RunRecord;
    const follow = t.follows()[0] as RunRecord;
    const admitted: unknown[] = [];
    const admit = ((r: unknown) => {
      admitted.push(r);
      return owner;
    }) as AdmitFn;
    // The guards alone decide: with nothing in the way the owner's turn would go on again.
    assert.ok(continuePlan(store, admit, owner));
    assert.equal(continuePlan(store, admit, { ...owner, harness: "claude" }), undefined);
    assert.equal(continuePlan(store, admit, { ...owner, end_reason: "step_limit" }), undefined);
    assert.equal(continuePlan(store, admit, follow), undefined);
    // The follow-up ran on its own since the owner wrote: one unattended turn is the limit here.
    store.settings.write("agent_limits", { ...store.settings.read("agent_limits"), runs: 1 });
    assert.equal(continuePlan(store, admit, owner), undefined);
    assert.equal(admitted.length, 1);
  } finally {
    await t.close();
  }
});
