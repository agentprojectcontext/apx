import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderConfig } from "../config.ts";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";
import { ProviderError } from "./types.ts";
import { readsImages } from "./vision.ts";
import { contextLimits } from "./windows.ts";

const BASE = "https://openrouter.ai/api/v1";
const MODELS = [
  ["moonshotai/kimi-k3.2-flash", 1_048_576],
  ["tencent/hy4.1-flash", 262_144],
  ["subquadratic/subq-savant-1.5", 4_194_304],
] as const;

function provider(base_url = BASE, transport: ProviderConfig["transport"] = "openai-chat"): ProviderConfig {
  return { id: "openrouter", base_url, transport, key: "none", models: [] };
}

test("only the exact OpenRouter chat routes have the documented windows and image input", () => {
  for (const [model, window] of MODELS) {
    const ref = `openrouter/${model}`;
    const official = () => provider();
    for (const [choice, endpoint] of [
      [ref, official],
      [`${ref}#high`, () => provider(`${BASE}/`)],
    ] as const) {
      assert.deepEqual(contextLimits(choice, endpoint), { window }, choice);
      assert.equal(readsImages(choice, endpoint), true, choice);
    }
    for (const [choice, endpoint] of [
      [ref, undefined],
      [ref, () => provider(BASE, "chatgpt-responses")],
      [ref, () => provider("https://gateway.example/v1")],
      [ref, () => provider("https://eu.openrouter.ai/api/v1")],
      [ref, () => provider(`${BASE}?region=us`)],
      [`${ref}:tee`, official],
      [`${ref}:free`, official],
      [`${ref}-preview`, official],
      [`openrouter/${model.split("/")[1]}`, official],
      [`gateway/${model}`, official],
      [`zen/${model}`, () => provider("https://opencode.ai/zen/v1")],
      [`acp:opencode/${model}`, official],
    ] as const) {
      assert.deepEqual(contextLimits(choice, endpoint), { window: undefined }, choice);
      assert.equal(readsImages(choice, endpoint), undefined, choice);
    }
  }
});

test("native OpenRouter chat sends images, preserves response metadata and skips oversized input", async () => {
  const home = tempDir("apx-openrouter-context-");
  try {
    const [model, fallbackWindow] = MODELS[1];
    const ref = `openrouter/${model}`;
    const requests: unknown[] = [];
    const llm = createLlm({
      providers: () => [provider()],
      firstByteMs: 1_000,
      secrets: createSecrets(home.path, "file", {}),
      media: () => ({ mime: "image/png", data: "AAAA" }),
      fetchImpl: async (url, init) => {
        assert.equal(String(url), `${BASE}/chat/completions`);
        requests.push(JSON.parse(String(init?.body)));
        return Response.json({
          choices: [
            {
              message: { content: "Fits", reasoning_details: [{ type: "reasoning.text", text: "Checked" }] },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 27, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 13 } },
        });
      },
    });
    const request = { models: [`${ref}#high`], tools: [], signal: new AbortController().signal };
    const result = await llm.complete({
      ...request,
      messages: [{ role: "user", content: "Look here", images: [{ media_id: "med_1", mime: "image/png" }] }],
    });
    assert.equal(llm.contextWindow?.(ref), fallbackWindow);
    assert.equal(llm.readsImages?.(ref), true);
    assert.equal(result.model, ref);
    assert.equal(result.fallbackWindow, fallbackWindow);
    assert.equal(result.effort, "high");
    assert.deepEqual(result.usage, { input: 27, output: 2, cached: 13 });
    assert.deepEqual(result.message.reasoning_details, [{ type: "reasoning.text", text: "Checked" }]);
    assert.deepEqual(requests, [
      {
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Look here" },
              { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
            ],
          },
        ],
      },
    ]);
    await assert.rejects(
      llm.complete({ ...request, messages: [{ role: "user", content: "x".repeat(1_060_000) }] }),
      (error: unknown) => error instanceof ProviderError && error.kind === "context",
    );
    assert.equal(requests.length, 1);
  } finally {
    await home.remove();
  }
});
