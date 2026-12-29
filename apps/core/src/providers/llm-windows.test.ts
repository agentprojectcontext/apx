import assert from "node:assert/strict";
import { test } from "node:test";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";
import { ProviderError } from "./types.ts";

test("Groq Qwen 3.8 dispatches images above 128K and rejects chats above 131,072 tokens", async () => {
  const home = tempDir("apx-qwen-context-");
  try {
    const seen: Array<{ model: string; messages: Array<{ content: unknown }> }> = [];
    const llm = createLlm({
      firstByteMs: 1_000,
      providers: () => [
        { id: "groq", transport: "openai-chat", base_url: "https://example.com", key: "none", models: [] },
      ],
      secrets: createSecrets(home.path, "file", {}),
      media: () => ({ mime: "image/png", data: "AAAA" }),
      fetchImpl: async (_url, init) => {
        seen.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] }));
      },
    });
    const text = "x".repeat(516_000);
    const request = {
      models: ["groq/qwen/qwen3.8-27b"],
      messages: [{ role: "user" as const, content: text, images: [{ media_id: "med_1", mime: "image/png" }] }],
      tools: [],
      signal: new AbortController().signal,
    };
    const result = await llm.complete(request);
    assert.equal(result.model, "groq/qwen/qwen3.8-27b");
    assert.equal(seen[0]?.model, "qwen/qwen3.8-27b");
    assert.deepEqual(seen[0]?.messages[0]?.content, [
      { type: "text", text },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ]);
    await assert.rejects(
      llm.complete({ ...request, messages: [{ role: "user", content: "x".repeat(528_000) }] }),
      (error: unknown) =>
        error instanceof ProviderError && error.kind === "context" && /smaller than this chat/.test(error.message),
    );
    assert.equal(seen.length, 1, "the oversized chat never reaches the provider");
  } finally {
    await home.remove();
  }
});

test("Gemini Helium's official limit is not applied when the Gemini provider points at a gateway", async () => {
  const home = tempDir("apx-helium-context-");
  try {
    const model = "gemini/gemini-helium";
    const official = "https://generativelanguage.googleapis.com/v1beta/openai";
    const gateway = "https://gateway.example/v1";
    const seen: string[] = [];
    let base_url = official;
    const llm = createLlm({
      firstByteMs: 1_000,
      providers: () => [{ id: "gemini", transport: "openai-chat", base_url, key: "none", models: [] }],
      secrets: createSecrets(home.path, "file", {}),
      fetchImpl: async (url) => {
        seen.push(String(url));
        base_url = official;
        return Response.json({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] });
      },
    });
    const request = {
      models: [`${model}#high`],
      messages: [{ role: "user" as const, content: "x".repeat(4_000_000) }],
      tools: [],
      signal: new AbortController().signal,
    };
    assert.equal(llm.contextWindow?.(model), 1_048_576);
    assert.equal((await llm.complete(request)).fallbackWindow, 1_048_576);
    const oversized = { ...request, messages: [{ role: "user" as const, content: "x".repeat(4_200_000) }] };
    await assert.rejects(
      llm.complete(oversized),
      (error: unknown) => error instanceof ProviderError && error.kind === "context",
    );
    base_url = gateway;
    assert.equal(llm.contextWindow?.(model), undefined);
    assert.equal((await llm.complete(oversized)).fallbackWindow, undefined, "the response follows the endpoint called");
    assert.deepEqual(seen, [`${official}/chat/completions`, `${gateway}/chat/completions`]);
  } finally {
    await home.remove();
  }
});

test("OpenRouter skips oversized Voxtral calls without blocking a neighboring model", async () => {
  const home = tempDir("apx-voxtral-context-");
  try {
    const model = "mistralai/voxtral-small-24b-2507";
    const neighbor = `${model}-preview`;
    const ref = `openrouter/${model}`;
    const seen: string[] = [];
    const llm = createLlm({
      firstByteMs: 1_000,
      providers: () => [
        {
          id: "openrouter",
          transport: "openai-chat",
          base_url: "https://openrouter.ai/api/v1",
          key: "none",
          models: [],
        },
      ],
      secrets: createSecrets(home.path, "file", {}),
      fetchImpl: async (_url, init) => {
        seen.push(JSON.parse(String(init?.body)).model);
        return Response.json({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] });
      },
    });
    const messages = (length: number) => [{ role: "user" as const, content: "x".repeat(length) }];
    const request = { models: [`${ref}#high`], tools: [], signal: new AbortController().signal };
    const oversized = { ...request, messages: messages(132_000) };
    await assert.rejects(
      llm.complete(oversized),
      (error: unknown) => error instanceof ProviderError && error.kind === "context",
    );
    const fits = await llm.complete({ ...request, messages: messages(128_000) });
    assert.equal(fits.model, ref);
    assert.equal(fits.fallbackWindow, 32_768);
    const fallback = await llm.complete({ ...oversized, models: [...request.models, `openrouter/${neighbor}`] });
    assert.equal(fallback.model, `openrouter/${neighbor}`);
    assert.equal(fallback.fallbackWindow, undefined);
    assert.deepEqual(seen, [model, neighbor], "oversized calls never reach Voxtral");
  } finally {
    await home.remove();
  }
});

for (const name of ["gpt-5.6-luna", "gpt-5.6-terra"]) {
  test(`${name} dispatches above 400K only on OpenAI and refuses above 1,050,000`, async () => {
    const home = tempDir("apx-context-");
    try {
      const seen: string[] = [];
      const llm = createLlm({
        firstByteMs: 1_000,
        providers: () =>
          ["openai", "chatgpt", "codex", "acme"].map((id) => ({
            id,
            transport: "openai-chat" as const,
            base_url: "https://example.com",
            key: "none",
            models: [name],
          })),
        secrets: createSecrets(home.path, "file", {}),
        fetchImpl: async (_url, init) => {
          seen.push((JSON.parse(String(init?.body)) as { model: string }).model);
          return new Response(JSON.stringify({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] }));
        },
      });
      const request = {
        models: [`openai/${name}#high`],
        messages: [{ role: "user" as const, content: "x".repeat(2_000_000) }],
        tools: [],
        signal: new AbortController().signal,
      };
      const out = await llm.complete(request);
      assert.equal(out.model, `openai/${name}`);
      assert.equal(out.message.content, "Fits");
      for (const provider of ["chatgpt", "codex", "acme"]) {
        await assert.rejects(
          llm.complete({ ...request, models: [`${provider}/${name}`] }),
          (error: unknown) => error instanceof ProviderError && error.kind === "context",
        );
      }
      await assert.rejects(
        llm.complete({ ...request, messages: [{ role: "user", content: "x".repeat(4_300_000) }] }),
        (error: unknown) => error instanceof ProviderError && error.kind === "context",
      );
      assert.deepEqual(seen, [name], "rejected requests never reach the provider");
    } finally {
      await home.remove();
    }
  });
}

for (const [id, base, prefix] of [
  ["openrouter", "https://openrouter.ai/api/v1", "openai/"],
  ["zen", "https://opencode.ai/zen/v1", ""],
] as const) {
  test(`${id} distinguishes a 1,050,000-token window from a 922,000-token input limit`, async () => {
    const home = tempDir("apx-api-context-");
    try {
      let base_url: string = base;
      const seen: unknown[] = [];
      const llm = createLlm({
        firstByteMs: 1_000,
        providers: () => [{ id, transport: "openai-chat", base_url, key: "none", models: [] }],
        secrets: createSecrets(home.path, "file", {}),
        fetchImpl: async (url, init) => {
          const { model } = JSON.parse(String(init?.body));
          seen.push([String(url), model]);
          return Response.json({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] });
        },
      });
      const models = [`${prefix}gpt-5.5`, `${prefix}gpt-5.6-terra`];
      for (const model of models) {
        base_url = base;
        const ref = `${id}/${model}#high`;
        const messages = (length: number) => [{ role: "user" as const, content: "x".repeat(length) }];
        const request = { models: [ref], tools: [], signal: new AbortController().signal };
        assert.equal(llm.contextWindow?.(ref), 1_050_000);
        const result = await llm.complete({ ...request, messages: messages(3_680_000) });
        assert.equal(result.fallbackWindow, 1_050_000);
        assert.equal(result.effort, "high");
        await assert.rejects(
          llm.complete({ ...request, messages: messages(3_700_000) }),
          (error: unknown) =>
            error instanceof ProviderError && error.kind === "context" && /922k tokens/.test(error.message),
        );
        base_url = "https://gateway.example/v1";
        assert.equal(llm.contextWindow?.(ref), 400_000);
        await assert.rejects(
          llm.complete({ ...request, messages: messages(3_680_000) }),
          (error: unknown) =>
            error instanceof ProviderError && error.kind === "context" && /400k tokens/.test(error.message),
        );
      }
      assert.deepEqual(
        seen,
        models.map((model) => [`${base}/chat/completions`, model]),
      );
    } finally {
      await home.remove();
    }
  });
}

for (const model of [
  "gpt-5.6-sol",
  "gpt-6-astra",
  "gpt-6.1-terra",
  "claude-opus-4-6",
  "claude-opus-4-8",
  "claude-sonnet-4-6",
]) {
  test(`${model} is dispatched for a chat above its former context fallback`, async () => {
    const home = tempDir("apx-context-");
    try {
      const seen: string[] = [];
      const llm = createLlm({
        firstByteMs: 1_000,
        providers: () => [
          {
            id: "acme",
            transport: "openai-chat",
            base_url: "https://example.com",
            key: "none",
            models: ["gpt-4o-mini", model],
          },
        ],
        secrets: createSecrets(home.path, "file", {}),
        fetchImpl: async (_url, init) => {
          seen.push((JSON.parse(String(init?.body)) as { model: string }).model);
          return new Response(JSON.stringify({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] }));
        },
      });
      const out = await llm.complete({
        models: ["acme"],
        messages: [{ role: "user", content: "x".repeat(2_000_000) }],
        tools: [],
        signal: new AbortController().signal,
      });
      assert.deepEqual(seen, [model], "skip the small model, not the documented large-context model");
      assert.equal(out.model, `acme/${model}`);
      assert.equal(out.message.content, "Fits");
    } finally {
      await home.remove();
    }
  });
}
