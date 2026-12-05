import assert from "node:assert/strict";
import { test } from "node:test";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";
import { imageLimit, readsImages } from "./vision.ts";

for (const effort of ["", "#high"]) {
  test(`Cerebras unknown-tier preflight skips an oversized Qwen call${effort}`, async () => {
    const home = tempDir("apx-context-");
    try {
      const sent: string[] = [];
      const llm = createLlm({
        firstByteMs: 5_000,
        providers: () => [
          {
            id: "cerebras",
            transport: "openai-chat",
            base_url: "https://cerebras.example.com",
            key: "none",
            models: [],
          },
          { id: "groq", transport: "openai-chat", base_url: "https://groq.example.com", key: "none", models: [] },
        ],
        secrets: createSecrets(home.path, "file", {}),
        fetchImpl: async (url) => {
          sent.push(String(url));
          return new Response(JSON.stringify({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] }));
        },
      });
      const complete = (content: string) =>
        llm.complete({
          models: [`cerebras/qwen-3.8-27b${effort}`, "groq/qwen/qwen3.8-27b"],
          messages: [{ role: "user", content }],
          tools: [],
          signal: new AbortController().signal,
        });
      const oversized = await complete("x".repeat(70_000 * 4));
      assert.equal(oversized.model, "groq/qwen/qwen3.8-27b");
      assert.deepEqual(sent, ["https://groq.example.com/chat/completions"]);
      assert.match(oversized.failed?.[0]?.why ?? "", /context \(66k tokens\).*chat \(70k tokens\)/);
      const small = await complete("Hello");
      assert.equal(small.model, "cerebras/qwen-3.8-27b");
      assert.equal(sent.at(-1), "https://cerebras.example.com/chat/completions");
      assert.equal(readsImages(small.model), true);
      assert.equal(imageLimit(small.model), undefined);
      assert.equal(imageLimit("groq/qwen/qwen3.8-27b"), 3);
    } finally {
      await home.remove();
    }
  });
}
