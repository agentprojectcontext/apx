// The owner enters the tab an agent waits for them in, from its card, and any way of saying "done" is the same answer.
// See DECISIONS.md#d-348
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { ApxClient, type ApxSocket } from "@apx/protocol/client";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

const llm = scriptedLlm((req, { said, afterTool }) => {
  if (!said.includes("sign in there")) return say("ok");
  return afterTool
    ? say(`Tool: ${String(req.messages.findLast((m) => m.role === "tool")?.content)}`)
    : callTool("h1", "browser_handoff", { tab: "t1", reason: "Pick your Acme account" });
});

let env: Awaited<ReturnType<typeof startCore>>;
let node: ApxSocket;
type Tab = { tab: string; url: string; title: string; profile: string; control: Record<string, unknown> };
let tabs: Tab[] = [];
const calls: string[] = [];
let handed: ((v: { resolved: boolean; url: string; title: string }) => void) | undefined;

before(async () => {
  env = await startCore({ llm });
  node = await new ApxClient({ url: env.core.url }).connect("node", ["browser"]);
  node.onRequest(async (method, raw) => {
    const p = (raw ?? {}) as Record<string, string>;
    const tab = tabs.find((t) => t.tab === p.tab);
    calls.push(`${method}${p.mode ? `:${p.mode}` : ""}`);
    if (method === "browser.hold") return { ok: true };
    if (method === "browser.tabs") return { tabs };
    if (method === "browser.open") {
      const opened: Tab = {
        tab: "t2",
        url: p.url ?? "",
        title: "Acme",
        profile: p.profile ?? "",
        control: { kind: "idle" },
      };
      tabs.push(opened);
      return opened;
    }
    if (method === "browser.handoff" && tab) {
      tab.control = { kind: "handoff", by: p.by, reason: p.reason, since: new Date().toISOString() };
      return new Promise((resolve) => {
        handed = resolve;
      });
    }
    if (method === "browser.control" && tab) {
      tab.control = p.mode === "user" ? { kind: "user", since: new Date().toISOString() } : { kind: "idle" };
      if (p.mode === "done") handed?.({ resolved: true, url: tab.url, title: tab.title });
      return tab;
    }
    throw new Error(`unexpected ${method}`);
  });
});
beforeEach(() => {
  calls.length = 0;
  tabs = [
    { tab: "t1", url: "http://127.0.0.1:9000/login", title: "Acme", profile: "shared", control: { kind: "idle" } },
  ];
});
after(async () => {
  node.close();
  await env.core.close();
  await env.cleanup();
});

/** A turn that stops asking the owner into its tab: the chat and its card. */
async function asked() {
  const thread = (await env.client.call("threads.create", { kind: "agent", agent_id: "superagent" })).id;
  await env.client.call("threads.send", { thread, text: "sign in there" });
  await waitFor(() => env.core.store.inputs.pending(thread).length === 1, "the card");
  await waitFor(() => tabs[0]?.control.kind === "handoff", "the tab to be the owner's");
  return { thread, input: env.core.store.inputs.pending(thread)[0]?.id ?? "" };
}
const lastSaid = (thread: string) => JSON.stringify(env.core.store.messages.list(thread, 20).at(-1)?.parts);

test("the card carries the tab, and pressing Done over the page answers it", async () => {
  const { thread, input } = await asked();
  const part = env.core.store.messages
    .list(thread, 20)
    .flatMap((m) => m.parts)
    .find((p) => p.type === "input");
  assert.deepEqual(part?.type === "input" && part.tab, {
    tab: "t1",
    url: "http://127.0.0.1:9000/login",
    title: "Acme",
  });
  assert.deepEqual(await env.client.call("browser.enter", { input }), { tab: "t1" });
  assert.equal(tabs[0]?.control.kind, "handoff", "it was theirs already");
  await env.client.call("browser.control", { tab: "t1", mode: "done" });
  await env.settle(thread, 15_000);
  assert.equal(env.core.store.inputs.get(input)?.state, "answered");
  assert.match(lastSaid(thread), /Tab t1 is yours again/);
});

test("a tab that closed meanwhile opens again on its page, and the agent is told which it is", async () => {
  const { thread, input } = await asked();
  tabs = [];
  assert.deepEqual(await env.client.call("browser.enter", { input }), { tab: "t2" });
  assert.equal(tabs[0]?.url, "http://127.0.0.1:9000/login");
  assert.equal(tabs[0]?.control.kind, "user");
  await env.client.call("runs.respond", { input, text: "Done" });
  await env.settle(thread, 15_000);
  assert.ok(calls.includes("browser.control:done"), "answering gives the tab back");
  assert.match(lastSaid(thread), /Tab t2 is yours again/);
  await assert.rejects(env.client.call("browser.enter", { input }), /no longer available/);
});

test("only a card that asks the owner into a tab lets them in", async () => {
  await assert.rejects(env.client.call("browser.enter", { input: "inp_none" }), /not found/);
});
