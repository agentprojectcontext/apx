import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { FlowGraph } from "@apx/protocol/flow-graph";
import { say, scriptedLlm, startCore } from "./engine/testkit.ts";
import { nativeEvent } from "./flow-inbound.ts";

test("native payloads preserve the provider shape, including arrays, primitives, forms and bytes", () => {
  for (const [type, raw, body] of [
    ["application/json", "null", null],
    ["application/vnd.example+json", "[1,false]", [1, false]],
    ["application/json", '"str"', "str"],
    ["text/xml", "<ok/>", "<ok/>"],
    ["application/octet-stream", "abc", "YWJj"],
    ["application/x-www-form-urlencoded", "tag=red&tag=blue", { tag: ["red", "blue"] }],
  ] as const) {
    const result = nativeEvent(
      { path: "/", method: "POST", headers: { "content-type": type }, body: Buffer.from(raw) },
      {},
    );
    assert.ok("data" in result);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)).body, body);
  }
});

type Env = Awaited<ReturnType<typeof startCore>>;
const trigger = {
  id: "hook",
  kind: "webhook",
  label: "Receive",
  methods: ["GET", "POST"],
  native: {
    queryKey: "hub.verify_token",
    signature: { header: "x-hub-signature-256", secret: "secret://provider_key" },
  },
} satisfies FlowGraph["nodes"][number];
async function open(env: Env, graph: FlowGraph) {
  const signing = randomUUID();
  await env.client.call("secrets.set", { name: "provider_key", value: signing });
  const project = (await env.client.call("projects.create", { name: "Native" })).project.id;
  const m = await env.client.call("flows.create", { project, name: "Receive", graph });
  const id = m.flow.id;
  await env.client.call("flows.publish", {
    flow: id,
    expectedDraftVersion: m.document.draftVersion ?? 0,
    expectedPublishedRevision: null,
    outward: (await env.client.call("flows.outward", { flow: id, graph })).keys,
  });
  await env.client.call("flows.set", { ...m.flow, enabled: true });
  const { token } = await env.client.call("flows.token_rotate", { flow: id });
  assert.ok(token);
  const { port } = await env.client.call("webhooks.get", {});
  const url = `http://127.0.0.1:${port}/flows/receive`;
  const get = (extra = "") => fetch(`${url}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=001234${extra}`);
  const post = (body: string, sign = body) =>
    fetch(url, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": `sha256=${createHmac("sha256", signing).update(sign).digest("hex")}`,
      },
    });
  return { id, token, get, post, url };
}
test("native webhook authenticates query or exact wire bytes before admission, never persists its key", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Unused")) });
  try {
    const { id, token, url, get, post } = await open(env, {
      schemaVersion: 2,
      nodes: [
        trigger,
        { id: "save", kind: "table_write", label: "Save", key: "last", value: { kind: "event", path: [] } },
      ],
      edges: [{ source: "hook", target: "save" }],
      layout: [],
    });
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await get("&hub.verify_token=wrong")).status, 401);
    assert.equal((await get()).status, 202);
    const row = () => env.core.store.flows.rowsPage(id, 10).rows[0]?.value;
    assert.doesNotMatch(JSON.stringify(row()), new RegExp(token));
    assert.deepEqual(row(), {
      method: "GET",
      query: { "hub.mode": "subscribe", "hub.challenge": "001234" },
      body: null,
      encoding: "none",
      contentType: "",
    });
    assert.equal((await post("[]", "[ ]")).status, 401);
    assert.equal((await post("{")).status, 400);
    assert.equal((await post("[ ]")).status, 202);
    assert.deepEqual(row(), { method: "POST", query: {}, body: [], encoding: "json", contentType: "application/json" });
    assert.deepEqual(await (await post("[ ]")).json(), { state: "duplicate" });
    assert.equal(env.core.store.flows.events(id, 10).length, 2);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

const verification = { field: "hub.challenge", guard: { name: "hub.mode", value: "subscribe" } };
test("one address answers a challenge without a run, then waits for the selected step on signed POST", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Unused")) });
  try {
    const { id, get, post } = await open(env, {
      schemaVersion: 2,
      nodes: [
        {
          ...trigger,
          native: {
            ...trigger.native,
            challenge: verification,
            reply: { status: 201, format: "json", after: "compute" },
          },
        },
        {
          id: "compute",
          kind: "js",
          label: "Compute",
          input: { kind: "event", path: ["body"] },
          code: "return {received: input[0].id};",
          timeoutMs: 2000,
        },
      ],
      edges: [{ source: "hook", target: "compute" }],
      layout: [],
    });
    assert.equal((await get("&hub.mode=invalid")).status, 403);
    const verify = await get();
    assert.equal(verify.status, 200);
    assert.match(verify.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(await verify.text(), "001234");
    assert.equal(env.core.store.flows.events(id, 10).length, 0);
    const send = () => post('[{"id":42}]');
    for (const res of await Promise.all([send(), send()])) {
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { received: 42 });
    }
    assert.equal(env.core.store.flows.events(id, 10).length, 1);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
test("immediate reply accepts native POST without awaiting later work", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Unused")) });
  try {
    const { post } = await open(env, {
      schemaVersion: 2,
      nodes: [
        {
          ...trigger,
          native: {
            ...trigger.native,
            challenge: verification,
            reply: { status: 200, format: "text", text: "EVENT_RECEIVED" },
          },
        },
        { id: "save", kind: "table_write", label: "Save", key: "last", value: { kind: "event", path: [] } },
      ],
      edges: [{ source: "hook", target: "save" }],
      layout: [],
    });
    const res = await post('{"object":"instagram","entry":[]}');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "EVENT_RECEIVED");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
