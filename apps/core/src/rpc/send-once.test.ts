import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { draftKeys } from "@apx/protocol/client";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

const llm = scriptedLlm(() => say("On it."));
let env: Awaited<ReturnType<typeof startCore>>;

before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

/** The core gets the message and answers, but the panel's deadline passed first: the answer never arrives. */
function loseAnswers(t: import("node:test").TestContext, count: number) {
  const keys: string[] = [];
  const realFetch = globalThis.fetch;
  let lost = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const res = await realFetch(url, init);
    if (!String(url).endsWith("/rpc/threads.send")) return res;
    keys.push((init.headers as Record<string, string>)["idempotency-key"] ?? "");
    if (lost++ >= count) return res;
    await res.arrayBuffer();
    throw new DOMException("signal timed out", "TimeoutError");
  });
  return keys;
}

const ownerTexts = async (thread: string, text: string) =>
  (await env.client.call("threads.get", { thread })).messages.filter(
    (m) => m.author.kind === "user" && m.parts.some((p) => p.type === "text" && p.text === text),
  );

test("a send whose answer was lost is asked again with the same key and lands once", async (t) => {
  const keys = loseAnswers(t, 1);
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  const sent = await env.client.callOnce("threads.send", { thread: chat.id, text: "Plan the Acme launch" }, "draft-1");
  assert.deepEqual(keys, ["draft-1", "draft-1"]);
  await env.settle(chat.id);
  const saved = await ownerTexts(chat.id, "Plan the Acme launch");
  assert.equal(saved.length, 1, "the core kept one message");
  assert.equal(saved[0]?.id, sent.message.id, "the retry got the first call's message back");
});

test("when every try is lost the draft comes back, and resending it keeps its key: still one message", async (t) => {
  const keys = loseAnswers(t, 3);
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  const drafts = draftKeys(() => `fresh-${keys.length}`);
  const draft = `${chat.id}\u0000Send the Northwind report`;
  const key = drafts.take(draft);
  await assert.rejects(
    env.client.callOnce("threads.send", { thread: chat.id, text: "Send the Northwind report" }, key),
    { name: "TimeoutError" },
  );
  drafts.giveBack(draft, key);
  const again = drafts.take(draft);
  assert.equal(again, key, "the same draft is sent with the same key");
  await env.client.callOnce("threads.send", { thread: chat.id, text: "Send the Northwind report" }, again);
  assert.deepEqual(keys, [key, key, key, key]);
  await env.settle(chat.id);
  assert.equal((await ownerTexts(chat.id, "Send the Northwind report")).length, 1);
  assert.notEqual(drafts.take(draft), key, "once sent, the same words later are a new message");
});
