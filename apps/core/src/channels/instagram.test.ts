import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

test("Instagram: challenge, raw signatures, one draft room across reels, isolated alerts and retry dedup", async (t) => {
  const secret = "ab".repeat(16),
    verify = "verify-test-webhook",
    account = "17811111111111111";
  const llm = scriptedLlm(() => say("Draft for review"));
  const env = await startCore({ llm });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const api = env.client,
    store = env.core.store;
  await api.call("webhooks.set", { mode: "custom", url: "https://example.org" });
  const { id } = await api.call("channels.add", {
    type: "instagram",
    label: "Photos",
    token: [account, secret, verify].join("\n"),
  });
  await api.call("channels.finish", { id, line: "business", answers: { kind: "new", name: "Editor" } });
  await waitFor(
    async () => (await api.call("channels.list", {})).channels.some((c) => c.id === id && c.status === "running"),
    "connected",
  );
  const { port } = await api.call("webhooks.get", {});
  const url = `http://127.0.0.1:${port}/hooks/${id}`;
  const q = `?hub.mode=subscribe&hub.challenge=001234&hub.verify_token=${verify}`;
  assert.equal((await fetch(`${url + q}x`)).status, 403);
  assert.equal((await fetch(`${url + q}&hub.challenge=1`)).status, 403);
  assert.equal(await (await fetch(url + q)).text(), "001234");
  const comment = (id: string, from = "222", field = "comments") => ({
    field,
    value: {
      from: { id: from, username: "visitor" },
      media: { id: `9${id}`, media_product_type: "REELS" },
      id,
      text: `hello ${id}`,
    },
  });
  const body = JSON.stringify({
    object: "instagram",
    entry: [
      { id: "111", changes: [comment("23")] },
      {
        id: account,
        changes: [comment("11"), comment("12"), comment("13", account), comment("14", "555", "live_comments")],
        messaging: [
          { sender: { id: "777" }, recipient: { id: account }, message: { mid: "mid-123", text: "private words" } },
        ],
      },
    ],
  });
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const post = async (data: string) =>
    (await fetch(url, { method: "POST", body: data, headers: { "x-hub-signature-256": signature } })).status;
  assert.equal(await post(`${body} `), 401);
  assert.deepEqual(await Promise.all([post(body), post(body)]), [200, 200]);
  const messages = (key: string) => store.messages.list(store.threads.byConversation(id, key)?.id ?? "missing");
  await waitFor(() => messages("comments").filter((m) => m.author.kind === "agent").length >= 2, "drafts in one room", {
    ms: 8000,
  });
  const comments = messages("comments");
  assert.equal(comments.filter((m) => m.author.kind === "person").length, 2);
  assert.match(JSON.stringify(comments), /hello 11/);
  assert.match(JSON.stringify(comments), /hello 12/);
  assert.doesNotMatch(JSON.stringify(comments), /hello (13|14|23)|private words/);
  assert.equal(messages("live_comments").length, 1);
  assert.equal(messages("messages").length, 1);
  assert.doesNotMatch(JSON.stringify(messages("messages")), /private words/);
  assert.equal(llm.calls.length, 2);
});
