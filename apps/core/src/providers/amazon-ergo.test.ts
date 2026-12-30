import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderConfig } from "../config.ts";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";
import { ProviderError } from "./types.ts";
import { readsImages } from "./vision.ts";
import { contextLimits } from "./windows.ts";

const ROUTES = [
  ["zen", "amazon-ergo-1.0", "https://opencode.ai/zen/v1", 1_048_576],
  ["zen", "amazon-ergo-1.0", "https://opencode.ai/inference/openai/v1", 1_048_576],
  ["openrouter", "amazon/ergo-1.0", "https://openrouter.ai/api/v1", 1_048_568],
] as const;

function provider(
  id: string,
  base_url: string,
  transport: ProviderConfig["transport"] = "openai-chat",
): ProviderConfig {
  return { id, base_url, transport, key: "none", models: [] };
}

for (const [id, model, base, window] of ROUTES) {
  test(`Ergo uses the documented context and text-only input on ${base}`, () => {
    for (const [ref, url] of [
      [`${id}/${model}`, base],
      [`${id}/${model}#high`, `${base}/`],
    ] as const) {
      const endpoint = () => provider(id, url);
      assert.deepEqual(contextLimits(ref, endpoint), { window });
      assert.equal(readsImages(ref, endpoint), false);
    }
  });

  test(`Ergo metadata does not leak beyond the exact ${base} chat model`, () => {
    const ref = `${id}/${model}`;
    const official = () => provider(id, base);
    for (const [otherRef, endpoint] of [
      [ref, undefined],
      [ref, () => undefined],
      [ref, () => provider(id, base, "chatgpt-responses")],
      [ref, () => provider(id, "https://gateway.example/v1")],
      [ref, () => provider(id, "https://opencode.ai/go/v1")],
      [ref, () => provider(id, "https://eu.openrouter.ai/api/v1")],
      [ref, () => provider(id, `${base}?region=us`)],
      [ref, () => provider(id, base.replace(".ai/", ".ai.example/"))],
      [`${ref}-20261201`, official],
      [`${ref}:free`, official],
      [`${ref}0`, official],
      [`${id}/other/${model}`, official],
      [`${id}/${id === "zen" ? "amazon/ergo-1.0" : "amazon-ergo-1.0"}`, official],
      [`opencode/${model}`, official],
      [`acp:opencode/${model}`, official],
      [`bedrock/${model}`, official],
    ] as const) {
      assert.deepEqual(contextLimits(otherRef, endpoint), { window: undefined }, otherRef);
      assert.equal(readsImages(otherRef, endpoint), undefined, otherRef);
    }
  });

  test(`Ergo on ${base} dispatches text, carries the route window, and skips oversized requests`, async () => {
    const home = tempDir("apx-ergo-context-");
    try {
      let baseUrl: string = base;
      const seen: Array<{ url: string; model: string; messages: Array<{ content: unknown }> }> = [];
      const llm = createLlm({
        firstByteMs: 1_000,
        providers: () => [provider(id, baseUrl)],
        secrets: createSecrets(home.path, "file", {}),
        media: () => ({ mime: "image/png", data: "AAAA" }),
        fetchImpl: async (url, init) => {
          seen.push({ ...JSON.parse(String(init?.body)), url: String(url) });
          return Response.json({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] });
        },
      });
      const ref = `${id}/${model}#high`;
      const text = "x".repeat(800_000);
      const message = { role: "user" as const, content: text, images: [{ media_id: "med_1", mime: "image/png" }] };
      const request = {
        models: [ref],
        messages: [message],
        tools: [],
        signal: new AbortController().signal,
      };
      assert.equal(llm.contextWindow?.(ref), window);
      assert.equal(llm.readsImages?.(ref), false);
      assert.equal((await llm.complete(request)).fallbackWindow, window);
      assert.equal(seen[0]?.url, `${base}/chat/completions`);
      assert.equal(seen[0]?.model, model);
      assert.equal(seen[0]?.messages[0]?.content, text);
      await assert.rejects(
        llm.complete({ ...request, messages: [{ role: "user", content: "x".repeat(4_200_000) }] }),
        (error: unknown) => error instanceof ProviderError && error.kind === "context",
      );
      assert.equal(seen.length, 1, "no API call for the oversized request");

      baseUrl = "https://gateway.example/v1";
      assert.equal(llm.contextWindow?.(ref), undefined);
      assert.equal(llm.readsImages?.(ref), undefined);
      const result = await llm.complete({
        ...request,
        messages: [{ ...message, content: "Gateway keeps the image" }],
      });
      assert.equal(result.fallbackWindow, undefined);
      assert.deepEqual(seen[1]?.messages[0]?.content, [
        { type: "text", text: "Gateway keeps the image" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
      ]);
    } finally {
      await home.remove();
    }
  });
}
