import assert from "node:assert/strict";
import { test } from "node:test";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";

for (const model of [
  "deepseek-flash",
  "deepseek-v4-flash-vision-exp",
  "deepseek-chat",
  "deepseek-r1",
  "deepseek-v4-pro",
]) {
  test(`DeepSeek ${model} sends user images only when vision is supported`, async () => {
    const home = tempDir("apx-deepseek-vision-");
    try {
      const seen: Array<{ model: string; messages: unknown[] }> = [];
      const llm = createLlm({
        providers: () => [
          { id: "deepseek", transport: "openai-chat", base_url: "https://example.com", key: "none", models: [] },
        ],
        secrets: createSecrets(home.path, "file", {}),
        firstByteMs: 1_000,
        media: () => ({ mime: "image/png", data: "AAAA" }),
        fetchImpl: async (_url, init) => {
          seen.push(JSON.parse(String(init?.body)));
          return new Response(
            JSON.stringify({ choices: [{ message: { content: "Received" }, finish_reason: "stop" }] }),
          );
        },
      });
      const result = await llm.complete({
        models: [`deepseek/${model}`],
        messages: [
          { role: "user", content: "Describe this picture", images: [{ media_id: "med_1", mime: "image/png" }] },
          { role: "assistant", content: "Previous answer" },
          { role: "user", content: "What color is it?" },
        ],
        tools: [],
        signal: new AbortController().signal,
      });
      assert.equal(result.message.content, "Received");
      assert.equal(result.model, `deepseek/${model}`);
      const vision = model === "deepseek-flash" || model === "deepseek-v4-flash-vision-exp";
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.model, model);
      assert.deepEqual(seen[0]?.messages, [
        {
          role: "user",
          content: vision
            ? [
                { type: "text", text: "Describe this picture" },
                { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
              ]
            : "Describe this picture",
        },
        { role: "assistant", content: "Previous answer" },
        { role: "user", content: "What color is it?" },
      ]);
    } finally {
      await home.remove();
    }
  });
}
