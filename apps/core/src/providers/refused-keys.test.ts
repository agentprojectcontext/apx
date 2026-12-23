import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ProviderConfig } from "../config.ts";
import { createSecrets } from "../secrets.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";
import { createRefusedKeys } from "./refused-keys.ts";
import { ProviderError } from "./types.ts";

const OLD = "fake-old-key-1111";
const NEW = "fake-new-key-2222";
const answer = () =>
  Response.json({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });

/** One keyed provider, a keyless server and a signed-in plan, all answered by `reply` (the key each call carried). */
function office(t: TestContext, reply: (key: string) => Response | Promise<Response>) {
  const dir = tempDir("apx-refused-");
  t.after(() => dir.remove());
  const secrets = createSecrets(dir.path, "file", {});
  secrets.set("acme", OLD);
  const providers: ProviderConfig[] = [
    { id: "acme", transport: "openai-chat", base_url: "http://acme.test", key: "secret://acme", models: ["m1"] },
    { id: "local", transport: "openai-chat", base_url: "http://local.test", key: "none", models: ["m1"] },
    { id: "plan", transport: "openai-chat", base_url: "http://plan.test", key: "oauth:plan", models: ["m1"] },
  ];
  let changes = 0;
  const keys = createRefusedKeys({
    current: (id) => secrets.resolve(providers.find((p) => p.id === id)?.key),
    onChange: () => changes++,
  });
  const llm = createLlm({
    providers: () => providers,
    secrets,
    keys,
    firstByteMs: 1000,
    retryDelayMs: 5,
    signIns: { "oauth:plan": { has: () => true, credentials: async () => ({ token: "plan-token", headers: {} }) } },
    fetchImpl: (async (_url: string, init: RequestInit) =>
      reply(new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "")) as typeof fetch,
  });
  const ask = (id = "acme") =>
    llm.complete({ models: [`${id}/m1`], messages: [], tools: [], signal: new AbortController().signal }).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
  return { secrets, keys, ask, changes: () => changes };
}

test("a key answered with 401 is marked once, and the mark goes when a call works", async (t) => {
  let status = 401;
  const o = office(t, () => (status === 200 ? answer() : new Response("User not found", { status })));
  assert.equal(o.keys.has("acme"), false);
  await o.ask();
  await o.ask();
  assert.equal(o.keys.has("acme"), true);
  assert.equal(o.changes(), 1, "told once, not on every call");
  status = 200;
  await o.ask();
  assert.equal(o.keys.has("acme"), false);
  assert.equal(o.changes(), 2);
});

test("a 403, another failure, a keyless server and a signed-in plan mark no key", async (t) => {
  let status = 403;
  const o = office(t, () => new Response("no", { status }));
  for (status of [403, 400, 402, 404]) await o.ask();
  status = 401;
  await o.ask("local");
  await o.ask("plan");
  for (const id of ["acme", "local", "plan"]) assert.equal(o.keys.has(id), false, id);
  assert.equal(o.changes(), 0);
});

test("a late 401 of the old key never marks the new one, nor does a late answer clear the new one's mark", async (t) => {
  const waiting: Array<(r: Response) => void> = [];
  const o = office(t, (key) =>
    key === OLD
      ? new Promise<Response>((resolve) => waiting.push(resolve))
      : new Response("User not found", { status: 401 }),
  );
  const [refused, worked] = [o.ask(), o.ask()];
  await waitFor(() => waiting.length === 2, "both calls on their way");
  o.secrets.set("acme", NEW);
  waiting[0]?.(new Response("User not found", { status: 401 }));
  await refused;
  assert.equal(o.keys.has("acme"), false);
  assert.equal(o.changes(), 0);
  await o.ask();
  assert.equal(o.keys.has("acme"), true);
  waiting[1]?.(answer());
  assert.equal(await worked, undefined, "the old key's call was answered");
  assert.equal(o.keys.has("acme"), true);
});

test("a changed key is not a refused one, and forgetting tells only when there was a mark", async (t) => {
  const o = office(t, () => new Response("User not found", { status: 401 }));
  o.keys.forget("acme");
  assert.equal(o.changes(), 0);
  await o.ask();
  o.secrets.set("acme", NEW);
  assert.equal(o.keys.has("acme"), false);
  o.keys.forget("acme");
  assert.equal(o.changes(), 2);
});

test("the key a provider repeats in its refusal never reaches the error, not even cut in half", async (t) => {
  // The error keeps the first 300 characters: here they end in the middle of the key.
  for (const body of [`Incorrect key ${OLD}`, `${"x".repeat(290)}${OLD}`]) {
    const err = await office(t, () => new Response(body, { status: 401 })).ask();
    assert.ok(err instanceof ProviderError);
    assert.match(err.message, /HTTP 401/);
    assert.ok(!err.message.includes(OLD.slice(0, 8)), err.message);
  }
});
