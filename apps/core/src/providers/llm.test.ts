import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ProviderConfig } from "../config.ts";
import { createSecrets } from "../secrets.ts";
import { toAnthropic } from "./anthropic-messages.ts";
import { REASONING } from "./chatgpt-responses.ts";
import { createLlm, retryWait } from "./llm.ts";
import { classifyHttp, limitKind, ProviderError, resetOf } from "./types.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "apx-llm-"));
const secrets = createSecrets(home, "file", {});
secrets.set("a", "key-a");
secrets.set("b", "key-b");

const providers: ProviderConfig[] = [
  { id: "pa", transport: "openai-chat", base_url: "http://a.test", key: "secret://a", models: ["m1", "m2"] },
  { id: "pb", transport: "openai-chat", base_url: "http://b.test", key: "secret://b", models: ["m3"] },
  { id: "pc", transport: "openai-chat", base_url: "http://c.test", key: "secret://missing", models: ["m4"] },
];

function sse(lines: object[]): Response {
  const body = `${lines.map((l) => `data: ${JSON.stringify(l)}`).join("\n")}\ndata: [DONE]`; // no trailing newline
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

test("falls back down the chain on overload and reports which model answered", async () => {
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(`${new URL(url).host}/${model}`);
      if (model === "m1") return new Response("overloaded", { status: 503 });
      return sse([
        { choices: [{ delta: { content: "ho" } }] },
        {
          choices: [{ delta: { content: "la" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 3, completion_tokens: 2 },
        },
      ]);
    }) as typeof fetch,
  });
  let streamed = "";
  const out = await llm.complete({
    models: ["pa"],
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
    onText: (t) => {
      streamed = t;
    },
  });
  assert.equal(out.model, "pa/m2");
  assert.equal(out.message.content, "hola");
  assert.equal(streamed, "hola");
  assert.equal(out.finish, "stop");
  assert.deepEqual(out.usage, { input: 3, output: 2 });
  assert.deepEqual(
    seen,
    ["a.test/m1", "a.test/m1", "a.test/m1", "a.test/m1", "a.test/m2"],
    "four tries, then the next",
  );
});

test("a short overload is waited out on the same model; a limit that lifts late moves on at once", async () => {
  let calls = 0;
  const brief = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async () =>
      ++calls < 3
        ? new Response("overloaded", { status: 503 })
        : sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }])) as unknown as typeof fetch,
  });
  const out = await brief.complete({
    models: ["pa"],
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
  });
  assert.equal(out.model, "pa/m1", "the third try on the first model answered");

  const seen: string[] = [];
  const late = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      return model === "m1"
        ? new Response("slow down", { status: 429, headers: { "retry-after": "600" } })
        : sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }]);
    }) as typeof fetch,
  });
  await late.complete({
    models: ["pa"],
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
  });
  assert.deepEqual(seen, ["m1", "m2"]);
});

test("the wait between tries doubles with jitter, honours a short Retry-After and gives up on a long one", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  const busy = new ProviderError("overloaded", "busy");
  for (const attempt of [0, 1, 2]) {
    const ms = retryWait(busy, attempt, 800, now) ?? -1;
    assert.ok(ms >= 400 * 2 ** attempt && ms <= 800 * 2 ** attempt, `attempt ${attempt}: ${ms}`);
  }
  assert.ok((retryWait(busy, 10, 800, now) ?? 0) <= 8000, "capped");
  const soon = new ProviderError("rate_limit", "429", new Date(now + 12_000).toISOString());
  assert.equal(retryWait(soon, 0, 800, now), 12_000);
  const late = new ProviderError("rate_limit", "429", new Date(now + 120_000).toISOString());
  assert.equal(retryWait(late, 0, 800, now), undefined);
});

test("models are tried in the given order; quota moves on; providers without a key are never called", async () => {
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      if (new URL(url).host === "b.test") return new Response("You exceeded your current quota", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "length" }] }));
    }) as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pb/m3", "pa", "pc"],
    messages: [],
    tools: [],
    signal: new AbortController().signal,
  });
  assert.deepEqual(seen, ["m3", "m1"]);
  assert.equal(out.model, "pa/m1");
  assert.equal(out.finish, "length");
  assert.equal(llm.label(), "pa, pb");
});

test("tool calls stream in fragments and keep provider extras", async () => {
  const llm = createLlm({
    providers: () => providers.slice(0, 1),
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async () =>
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "f", arguments: '{"a"' } }] } }] },
        {
          choices: [
            { delta: { tool_calls: [{ index: 0, function: { arguments: ":1}" } }] }, finish_reason: "tool_calls" },
          ],
        },
      ])) as unknown as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pa"],
    messages: [],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
  });
  assert.equal(out.message.tool_calls?.[0]?.function.arguments, '{"a":1}');
  assert.equal(out.finish, "tool_calls");
});

test("streamed tool calls with missing indexes are dense and preserve their original order", async () => {
  const llm = createLlm({
    providers: () => providers.slice(0, 1),
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async () =>
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 3, id: "later", function: { name: "second_tool" } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: "first_tool", arguments: "{}" } }] } }] },
        {
          choices: [
            { delta: { tool_calls: [{ index: 3, function: { arguments: "{}" } }] }, finish_reason: "tool_calls" },
          ],
        },
      ])) as unknown as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pa"],
    messages: [],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
  });
  assert.deepEqual(out.message.tool_calls, [
    { id: "call_1", type: "function", function: { name: "first_tool", arguments: "{}" } },
    { id: "later", type: "function", function: { name: "second_tool", arguments: "{}" } },
  ]);
  assert.equal(out.finish, "tool_calls");
});

test("index-less fragments continue the call they belong to; a call with no name is dropped", async () => {
  const llm = createLlm({
    providers: () => providers.slice(0, 1),
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async () =>
      sse([
        { choices: [{ delta: { tool_calls: [{ id: "a", function: { name: "first", arguments: '{"x":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ function: { arguments: "1}" } }] } }] },
        { choices: [{ delta: { tool_calls: [{ id: "b", function: { name: "second", arguments: "{}" } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 7, function: { arguments: "{}" } }] } }] },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      ])) as unknown as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pa"],
    messages: [],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
  });
  assert.deepEqual(out.message.tool_calls, [
    { id: "a", type: "function", function: { name: "first", arguments: '{"x":1}' } },
    { id: "b", type: "function", function: { name: "second", arguments: "{}" } },
  ]);
});

test("a whole (non-streamed) answer keeps only readable tool calls and fills a missing id", async () => {
  const llm = createLlm({
    providers: () => providers.slice(0, 1),
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  null,
                  { type: "function" },
                  { id: "x", type: "function", function: { arguments: "{}" } },
                  { type: "function", function: { name: "kept", arguments: "{}" } },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
      )) as typeof fetch,
  });
  const out = await llm.complete({ models: ["pa"], messages: [], tools: [], signal: new AbortController().signal });
  assert.deepEqual(out.message.tool_calls, [
    { id: "call_3", type: "function", function: { name: "kept", arguments: "{}" } },
  ]);
});

test("anthropic conversion: leading system, later notes as user text, tool calls and results as blocks", () => {
  const { system, messages } = toAnthropic([
    { role: "system", content: "S" },
    { role: "user", content: "u1" },
    {
      role: "assistant",
      content: "thinking",
      tool_calls: [{ id: "t1", type: "function", function: { name: "f", arguments: '{"x":1}' } }],
    },
    { role: "tool", tool_call_id: "t1", content: "r1" },
    { role: "system", content: "note" },
  ]);
  assert.equal(system, "S");
  assert.deepEqual(messages, [
    { role: "user", content: [{ type: "text", text: "u1" }] },
    {
      role: "assistant",
      content: [
        { type: "text", text: "thinking" },
        { type: "tool_use", id: "t1", name: "f", input: { x: 1 } },
      ],
    },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "t1", content: "r1" },
        { type: "text", text: "<system_note>\nnote\n</system_note>" },
      ],
    },
  ]);
});

test("anthropic: the system prompt and the conversation's last block are marked for its cache; cached tokens count in input", async () => {
  secrets.set("c", "key-c");
  let body: { system?: unknown; messages: Array<{ content: Array<Record<string, unknown>> }> } | undefined;
  const llm = createLlm({
    providers: () => [
      { id: "an", transport: "anthropic-messages", base_url: "http://an.test", key: "secret://c", models: ["m"] },
    ],
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return sse([
        {
          type: "message_start",
          message: { usage: { input_tokens: 10, cache_read_input_tokens: 3000, cache_creation_input_tokens: 200 } },
        },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } },
      ]);
    }) as typeof fetch,
  });
  const out = await llm.complete({
    models: ["an/m"],
    messages: [
      { role: "system", content: "You are Roby." },
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "and now?" },
    ],
    tools: [],
    signal: new AbortController().signal,
  });
  assert.deepEqual(body?.system, [{ type: "text", text: "You are Roby.", cache_control: { type: "ephemeral" } }]);
  const blocks = body?.messages.flatMap((m) => m.content) ?? [];
  assert.deepEqual(blocks.at(-1), { type: "text", text: "and now?", cache_control: { type: "ephemeral" } });
  assert.equal(blocks.filter((b) => b.cache_control).length, 1, "only the last block of the conversation");
  assert.deepEqual(out.usage, { input: 3210, output: 2, cached: 3000 });
});

test("a per-model quota (Gemini's 429) moves on to the same provider's next model", async () => {
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers.slice(0, 1),
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      if (model === "m1") return new Response("You exceeded your current quota", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    }) as typeof fetch,
  });
  const out = await llm.complete({ models: ["pa"], messages: [], tools: [], signal: new AbortController().signal });
  assert.deepEqual(seen, ["m1", "m2"]);
  assert.equal(out.model, "pa/m2");
});

test("images: references in the log, bytes only in the call; OpenAI as image_url parts, Anthropic as image blocks", async () => {
  let body: { messages: Array<{ role: string; content: unknown }> } | undefined;
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    media: (id) => (id === "med_1" ? { mime: "image/png", data: "AAAA" } : undefined),
    fetchImpl: (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "a cat" }, finish_reason: "stop" }] }));
    }) as typeof fetch,
  });
  const messages = [
    {
      role: "user" as const,
      content: "what is this?",
      images: [
        { media_id: "med_1", mime: "image/png" },
        { media_id: "gone", mime: "image/png" },
      ],
    },
  ];
  await llm.complete({ models: ["pa"], messages, tools: [], signal: new AbortController().signal });
  assert.deepEqual(body?.messages[0]?.content, [
    { type: "text", text: "what is this?" },
    { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
  ]);
  assert.equal(messages[0]?.images[0] && "data" in messages[0].images[0], false, "the log's item is not changed");
  const a = toAnthropic([
    { role: "user", content: "see", images: [{ media_id: "x", mime: "image/png", data: "BBBB" }] },
  ]);
  assert.deepEqual(a.messages[0]?.content[1], {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "BBBB" },
  });
});

test("a model known not to read images gets the chat's words without its pictures", async () => {
  let body: { messages: Array<{ role: string; content: unknown }> } | undefined;
  const llm = createLlm({
    providers: () => [{ ...(providers[0] as ProviderConfig), models: ["deepseek-chat"] }],
    secrets,
    firstByteMs: 1000,
    media: () => ({ mime: "image/png", data: "AAAA" }),
    fetchImpl: (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    }) as typeof fetch,
  });
  const messages = [
    { role: "user" as const, content: "what is this?", images: [{ media_id: "i1", mime: "image/png" }] },
  ];
  await llm.complete({ models: ["pa"], messages, tools: [], signal: new AbortController().signal });
  assert.deepEqual(body?.messages[0], { role: "user", content: "what is this?" });
});

test("a call carries the newest 4 images of the chat; older ones stay references", async () => {
  let body: { messages: Array<{ role: string; content: unknown }> } | undefined;
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    media: (id) => ({ mime: "image/png", data: id }),
    fetchImpl: (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    }) as typeof fetch,
  });
  const img = (id: string) => ({ media_id: id, mime: "image/png" });
  const messages = [
    { role: "user" as const, content: "first", images: [img("i1"), img("i2"), img("i3")] },
    { role: "assistant" as const, content: "seen" },
    { role: "user" as const, content: "more", images: [img("i4"), img("i5"), img("i6")] },
  ];
  await llm.complete({ models: ["pa"], messages, tools: [], signal: new AbortController().signal });
  const urls = (body?.messages ?? []).flatMap((m) =>
    Array.isArray(m.content)
      ? (m.content as Array<{ type: string; image_url?: { url: string } }>).flatMap((p) =>
          p.type === "image_url" ? [p.image_url?.url.split(",")[1]] : [],
        )
      : [],
  );
  assert.deepEqual(urls, ["i3", "i4", "i5", "i6"]);
});

test("a server that cuts a long chat to its small context does not answer it; the reasons of every model come back", async () => {
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      if (model === "m1") return new Response("You exceeded your current quota", { status: 429 });
      return sse([
        { choices: [{ delta: { content: "half-blind answer" }, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: 4096, completion_tokens: 3 } },
      ]);
    }) as typeof fetch,
  });
  const shown: string[] = [];
  await assert.rejects(
    llm.complete({
      models: ["pa/m1", "pa/m2"],
      messages: [{ role: "user", content: "x".repeat(200_000) }],
      tools: [],
      signal: new AbortController().signal,
      onText: (t) => shown.push(t),
    }),
    (err: Error) => {
      assert.match(err.message, /^pa\/m1: .*quota/m);
      assert.match(err.message, /^pa\/m2: the server read only 4k tokens of this chat \(50k tokens\)/m);
      return true;
    },
  );
  assert.equal(shown.at(-1), "", "the cut answer does not stay on screen");
});

test("a small input figure that is not a context length is a prompt cache, not a cut: the answer stands", async () => {
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async () =>
      sse([
        { choices: [{ delta: { content: "cached answer" }, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: 812, completion_tokens: 3 } },
      ])) as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pa/m2"],
    messages: [{ role: "user", content: "x".repeat(200_000) }],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
  });
  assert.equal(out.message.content, "cached answer");
});

test("when the first model fails and the next answers, the answer says which failed and why", async () => {
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      if (model === "m1") return new Response("You exceeded your current quota", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    }) as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pa/m1", "pa/m2"],
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
  });
  assert.equal(out.model, "pa/m2");
  assert.equal(out.failed?.length, 1);
  assert.equal(out.failed?.[0]?.model, "pa/m1");
  assert.match(out.failed?.[0]?.why ?? "", /quota/);
});

test("a usage limit stops the chain with the earliest reset any model gave, whatever else was down", async () => {
  const now = Date.now();
  const soon = new Date(Math.ceil(now / 1000) * 1000 + 3600_000);
  const late = new Date(soon.getTime() + 3 * 3600_000);
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      // A subscription plan's shape: the reset inside the error object, in epoch seconds.
      if (model === "m1")
        return new Response(
          JSON.stringify({ error: { type: "usage_limit_reached", resets_at: Math.floor(late.getTime() / 1000) } }),
          { status: 429 },
        );
      if (model === "m2") return new Response("overloaded", { status: 503 });
      // A Retry-After header, in seconds.
      return new Response("You exceeded your current quota", {
        status: 429,
        headers: { "retry-after": String(Math.round((soon.getTime() - Date.now()) / 1000)) },
      });
    }) as typeof fetch,
  });
  const err = await llm
    .complete({ models: ["pa/m1", "pa/m2", "pb/m3"], messages: [], tools: [], signal: new AbortController().signal })
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  assert.ok(err instanceof ProviderError);
  assert.equal(err.kind, "quota");
  assert.ok(err.limit);
  const reset = Date.parse(err.resetsAt ?? "");
  assert.ok(Math.abs(reset - soon.getTime()) < 5000, `earliest reset, got ${err.resetsAt}`);
  // Every model's reason is still there.
  assert.match(err.message, /pa\/m1: .*usage_limit_reached/);
  assert.match(err.message, /pb\/m3: .*quota/);
  // A plan's "usage_limit_reached" is its quota, not a pause to retry after.
  assert.equal(seen.filter((m) => m === "m1").length, 1);
  // m2 was only down: the turn may ask the chain again before it waits for the reset.
  assert.equal(err.passing, true);
});

test("a model at its usage limit is passed over for a while, and answers again past its reset", async () => {
  // The provider's reset is read against real time (an implausible one is dropped): the test's clock starts there.
  let clock = Math.ceil(Date.now() / 1000) * 1000;
  const reset = new Date(clock + 4 * 3600_000).toISOString();
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    now: () => clock,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      if (model === "m1" && clock < Date.parse(reset))
        return new Response(
          JSON.stringify({ error: { type: "usage_limit_reached", resets_at: Date.parse(reset) / 1000 } }),
          { status: 429 },
        );
      return sse([{ choices: [{ delta: { content: `from ${model}` } }] }]);
    }) as typeof fetch,
  });
  const call = (models: string[]) =>
    llm.complete({ models, messages: [], tools: [], signal: new AbortController().signal, onText: () => {} }).then(
      (out) => out,
      (e: unknown) => (e instanceof ProviderError ? e : new ProviderError("network", String(e))),
    );
  const first = await call(["pa/m1", "pb/m3"]);
  assert.ok(!(first instanceof Error) && first.model === "pb/m3");
  // The next turn goes straight to the backup, and says why the first choice was skipped.
  clock += 60_000;
  const second = await call(["pa/m1", "pb/m3"]);
  assert.ok(!(second instanceof Error) && second.model === "pb/m3");
  assert.match(second.failed?.[0]?.why ?? "", /usage limit has not lifted yet \(HTTP 429: .*usage_limit_reached/);
  assert.deepEqual(seen, ["m1", "m3", "m3"]);
  // With no backup, a held model stops the work with its reset without being asked.
  const alone = await call(["pa/m1"]);
  assert.ok(alone instanceof ProviderError && alone.limit);
  assert.equal(alone.resetsAt, reset);
  assert.equal(alone.passing, false, "a chain that is only limited waits for the reset");
  assert.equal(seen.length, 3);
  // Past the reset it answers again.
  clock = Date.parse(reset) + 1000;
  const back = await call(["pa/m1", "pb/m3"]);
  assert.ok(!(back instanceof Error) && back.model === "pa/m1");
});

test("a key to fix is told as such, even when another model hit a limit; a short rate limit is a pause", async () => {
  const fetchWith = (second: () => Response) =>
    (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      return model === "m1" ? new Response("You exceeded your current quota", { status: 429 }) : second();
    }) as typeof fetch;
  const fail = (fetchImpl: typeof fetch, models: string[]) =>
    createLlm({ providers: () => providers, secrets, firstByteMs: 1000, retryDelayMs: 5, fetchImpl })
      .complete({ models, messages: [], tools: [], signal: new AbortController().signal })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
  const revoked = await fail(
    fetchWith(() => new Response("bad key", { status: 401 })),
    ["pa/m1", "pb/m3"],
  );
  assert.ok(revoked instanceof ProviderError);
  assert.equal(revoked.kind, "auth");
  assert.equal(revoked.limit, false);
  assert.match(revoked.message, /pa\/m1: .*quota/);

  const pause = new ProviderError("rate_limit", "HTTP 429: slow down", new Date(Date.now() + 30_000).toISOString());
  assert.equal(pause.limit, false, "lifts in 30 seconds");
  const long = new ProviderError("rate_limit", "HTTP 429: slow down", new Date(Date.now() + 3600_000).toISOString());
  assert.equal(long.limit, true);
  assert.equal(new ProviderError("rate_limit", "HTTP 429: slow down").limit, true, "unsaid: may be long");
});

test("a request a backup model refuses does not hide the first model's limit: the work waits for its reset", async () => {
  const reset = new Date(Math.ceil(Date.now() / 1000) * 1000 + 3600_000);
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      if (model === "m1")
        return new Response(
          JSON.stringify({ error: { type: "usage_limit_reached", resets_at: Math.floor(reset.getTime() / 1000) } }),
          { status: 429 },
        );
      return new Response("Function call is missing a thought_signature", { status: 400 });
    }) as typeof fetch,
  });
  const err = await llm
    .complete({ models: ["pa/m1", "pb/m3"], messages: [], tools: [], signal: new AbortController().signal })
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  assert.ok(err instanceof ProviderError);
  assert.ok(
    err.limit,
    `a limit, so the stopped turn resumes at the reset; got ${err instanceof Error ? err.message : err}`,
  );
  assert.equal(err.resetsAt, reset.toISOString());
  assert.match(err.message, /pb\/m3: .*thought_signature/);

  // With no model at its limit, the refusal is what the chain ends with.
  const alone = await llm
    .complete({ models: ["pb/m3"], messages: [], tools: [], signal: new AbortController().signal })
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  assert.ok(alone instanceof ProviderError);
  assert.equal(alone.kind, "bad_request");
  assert.equal(alone.limit, false);
});

test("a chain that fails for other reasons only is not a usage limit", async () => {
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async () => new Response("bad key", { status: 401 })) as typeof fetch,
  });
  const err = await llm
    .complete({ models: ["pa/m1", "pb/m3"], messages: [], tools: [], signal: new AbortController().signal })
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  assert.ok(err instanceof ProviderError);
  assert.equal(err.kind, "auth");
  assert.equal(err.limit, false);
  assert.equal(err.resetsAt, undefined);
});

test("a 429's reset is read from Retry-After or the body, and an implausible one is dropped", () => {
  const now = Date.parse("2026-03-02T10:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  assert.equal(resetOf("", new Headers({ "retry-after": "120" }), now), iso(now + 120_000));
  assert.equal(
    resetOf("", new Headers({ "retry-after": "Mon, 02 Mar 2026 12:00:00 GMT" }), now),
    "2026-03-02T12:00:00.000Z",
  );
  assert.equal(
    resetOf(JSON.stringify({ resets_at: "2026-03-02T14:30:00Z" }), undefined, now),
    "2026-03-02T14:30:00.000Z",
  );
  assert.equal(resetOf(JSON.stringify({ error: { resets_in_seconds: 60 } }), undefined, now), iso(now + 60_000));
  // OpenRouter: the provider's headers inside the error's metadata, in epoch milliseconds.
  const openrouter = { error: { code: 429, metadata: { headers: { "X-RateLimit-Reset": String(now + 3600_000) } } } };
  assert.equal(resetOf(JSON.stringify(openrouter), undefined, now), iso(now + 3600_000));
  // Gemini: a retry delay in its error details.
  const gemini = { error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "34s" }] } };
  assert.equal(resetOf(JSON.stringify(gemini), undefined, now), iso(now + 34_000));
  assert.equal(resetOf("You exceeded your current quota", undefined, now), undefined);
  assert.equal(resetOf(JSON.stringify({ resets_at: 1 }), undefined, now), undefined, "long past");
  assert.equal(resetOf(JSON.stringify({ resets_at: "2027-03-02T10:00:00Z" }), undefined, now), undefined, "a year out");
});

test("a pause to slow down is told apart from a plan that is out, in every wording providers use", () => {
  // OpenAI's standard pause says "limit reached" too: it is a wait of seconds, not the plan's limit.
  assert.equal(
    limitKind("rate_limit_exceeded Rate limit reached for gpt-5 in organization org-x. Try again in 2s."),
    "rate_limit",
  );
  assert.equal(limitKind("Too many requests, slow down"), "rate_limit");
  assert.equal(limitKind("usage_limit_reached The usage limit has been reached"), "quota");
  assert.equal(limitKind("You exceeded your current quota, please check your plan and billing details."), "quota");
  assert.equal(limitKind("You have exceeded your monthly included credits"), "quota");
  assert.equal(limitKind("insufficient_quota"), "quota");
  assert.equal(limitKind("The image you provided requires 70161 patches, exceeding the limit of 30000."), undefined);
});

test("a model held for a far reset is asked again within minutes, so credit the owner adds is used at once", async () => {
  let clock = Math.ceil(Date.now() / 1000) * 1000;
  // The plan's weekly reset is days away; the owner adds credit soon after.
  const reset = new Date(clock + 4 * 24 * 3600_000).toISOString();
  let credit = false;
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    now: () => clock,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      if (!credit)
        return new Response(
          JSON.stringify({ error: { type: "usage_limit_reached", resets_at: Date.parse(reset) / 1000 } }),
          { status: 429 },
        );
      return sse([{ choices: [{ delta: { content: `from ${model}` } }] }]);
    }) as typeof fetch,
  });
  const call = () =>
    llm
      .complete({ models: ["pa/m1"], messages: [], tools: [], signal: new AbortController().signal, onText: () => {} })
      .then(
        (out) => out,
        (e: unknown) => (e instanceof ProviderError ? e : new ProviderError("network", String(e))),
      );
  const stopped = await call();
  assert.ok(stopped instanceof ProviderError && stopped.limit);
  assert.equal(stopped.resetsAt, reset, "the stop still says when the provider's limit lifts");
  // Right after, the held model is not asked again.
  clock += 60_000;
  assert.ok((await call()) instanceof ProviderError);
  assert.equal(seen.length, 1);
  // The owner adds credit; within minutes the model is asked again and answers.
  credit = true;
  clock += 5 * 60_000;
  const back = await call();
  assert.ok(!(back instanceof Error) && back.model === "pa/m1");
  assert.equal(seen.length, 2);
});

test("a request the plan refuses is not its usage limit: the model is asked again next turn; the plan's limit holds it", async () => {
  const seen: string[] = [];
  const plan: ProviderConfig[] = [
    { id: "px", transport: "chatgpt-responses", base_url: "http://x.test", key: "secret://a", models: ["s1", "s2"] },
    ...providers,
  ];
  const failure: Record<string, object> = {
    s1: {
      type: "response.failed",
      response: {
        error: {
          code: "invalid_image",
          message: "The image you provided requires 70161 patches after processing, exceeding the limit of 30000.",
        },
      },
    },
    s2: { type: "error", error: { type: "usage_limit_reached", message: "The usage limit has been reached" } },
  };
  const llm = createLlm({
    providers: () => plan,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      const failed = failure[model];
      return failed ? sse([failed]) : sse([{ choices: [{ delta: { content: `from ${model}` } }] }]);
    }) as typeof fetch,
  });
  const call = (models: string[]) =>
    llm.complete({ models, messages: [], tools: [], signal: new AbortController().signal, onText: () => {} });
  const first = await call(["px/s1", "pb/m3"]);
  assert.equal(first.model, "pb/m3");
  assert.match(first.failed?.[0]?.why ?? "", /exceeding the limit of 30000/);
  await call(["px/s1", "pb/m3"]);
  assert.deepEqual(seen, ["s1", "m3", "s1", "m3"]);
  // The plan's own limit is held: the next turn does not ask it.
  await call(["px/s2", "pb/m3"]);
  const held = await call(["px/s2", "pb/m3"]);
  assert.deepEqual(seen.slice(4), ["s2", "m3", "m3"]);
  assert.match(held.failed?.[0]?.why ?? "", /usage limit has not lifted yet \(The usage limit has been reached\)/);
});

test("Gemini gets a placeholder signature on tool calls another model made; other providers get the calls as they were", async () => {
  const sent: Record<string, Array<{ tool_calls?: Array<Record<string, unknown>> }>> = {};
  const both: ProviderConfig[] = [
    {
      id: "gemini",
      transport: "openai-chat",
      base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
      key: "secret://a",
      models: ["g"],
    },
    ...providers,
  ];
  const llm = createLlm({
    providers: () => both,
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async (url: string, init: RequestInit) => {
      sent[new URL(url).host] = (JSON.parse(String(init.body)) as { messages: [] }).messages;
      return sse([{ choices: [{ delta: { content: "ok" } }] }]);
    }) as typeof fetch,
  });
  const own = { google: { thought_signature: "real-signature" } };
  const messages = [
    { role: "user" as const, content: "plan it" },
    {
      role: "assistant" as const,
      content: null,
      tool_calls: [
        { id: "c1", type: "function" as const, function: { name: "plan", arguments: "{}" } },
        { id: "c2", type: "function" as const, function: { name: "plan", arguments: "{}" }, extra_content: own },
      ],
    },
    { role: "tool" as const, tool_call_id: "c1", content: "done" },
    { role: "tool" as const, tool_call_id: "c2", content: "done" },
  ];
  for (const models of [["gemini/g"], ["pa/m1"]])
    await llm.complete({ models, messages, tools: [], signal: new AbortController().signal, onText: () => {} });
  const gemini = sent["generativelanguage.googleapis.com"]?.[1]?.tool_calls ?? [];
  assert.deepEqual(gemini[0]?.extra_content, { google: { thought_signature: "skip_thought_signature_validator" } });
  assert.deepEqual(gemini[1]?.extra_content, own);
  const other = sent["a.test"]?.[1]?.tool_calls ?? [];
  assert.equal(other[0]?.extra_content, undefined);
});

test("a model the provider retired is told as such and the provider's next model still answers", async () => {
  const seen: string[] = [];
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    retryDelayMs: 5,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      seen.push(model);
      if (model === "m1")
        return new Response(
          JSON.stringify({
            error: { message: "The model `m1` has been decommissioned", code: "model_decommissioned" },
          }),
          { status: 400 },
        );
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    }) as typeof fetch,
  });
  const out = await llm.complete({
    models: ["pa/m1", "pa/m2"],
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
  });
  assert.equal(out.model, "pa/m2", "a retired model does not rule out its provider");
  assert.deepEqual(seen, ["m1", "m2"], "not retried");
  assert.match(out.failed?.[0]?.why ?? "", /no longer offered/);

  await assert.rejects(
    llm.complete({
      models: ["pa/m1"],
      messages: [{ role: "user", content: "hi" }],
      tools: [],
      signal: new AbortController().signal,
    }),
    (e: unknown) => e instanceof ProviderError && e.kind === "model_gone" && /Engines and models/.test(e.message),
  );
});

test("retired or unknown model answers are told apart from a plain bad request", () => {
  for (const [status, body, kind] of [
    [400, "Unsupported parameter: temperature", "bad_request"],
    [400, '{"error":{"message":"openai/gpt-x is not a valid model ID"}}', "model_gone"],
    [404, '{"error":{"code":404,"message":"models/gemini-9 is not found for API version v1beta"}}', "model_gone"],
    [400, "The model `qwen-old` does not exist or you do not have access to it.", "model_gone"],
    [
      400,
      '{"error":{"code":"context_length_exceeded","message":"maximum context length is 128000 tokens"}}',
      "context",
    ],
    [
      400,
      '{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens"}}',
      "context",
    ],
    [413, "Request too large: too many tokens", "context"],
  ] as const) {
    assert.equal(classifyHttp(status, body).kind, kind, body);
  }
});

test("a chat no model's context fits fails as too long, not as a sign-in to fix", async () => {
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async () => {
      throw new Error("not called: the chat does not fit");
    }) as unknown as typeof fetch,
  });
  await assert.rejects(
    llm.complete({
      models: ["pa/llama-small"],
      messages: [{ role: "user", content: "x".repeat(600_000) }],
      tools: [],
      signal: new AbortController().signal,
    }),
    (e: unknown) => e instanceof ProviderError && e.kind === "context" && /smaller than this chat/.test(e.message),
  );
});

test("encrypted reasoning carried on the chat does not count as words toward a model's context", async () => {
  let called = 0;
  const llm = createLlm({
    providers: () => providers,
    secrets,
    firstByteMs: 1000,
    fetchImpl: (async () => {
      called++;
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    }) as unknown as typeof fetch,
  });
  // 50k tokens of words and 150k of encrypted reasoning: the provider reads the blob as far fewer tokens.
  const blob = "Zx9".repeat(200_000);
  const out = await llm.complete({
    models: ["pa/llama-small"],
    messages: [
      { role: "user", content: "x".repeat(200_000) },
      { role: "assistant", content: "done", [REASONING]: [{ model: "gpt", summary: [], encrypted_content: blob }] },
      { role: "user", content: "next" },
    ],
    tools: [],
    signal: new AbortController().signal,
  });
  assert.equal(called, 1);
  assert.equal(out.message.content, "ok");
});
