import assert from "node:assert/strict";
import { test } from "node:test";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createLlm } from "./llm.ts";
import { ProviderError } from "./types.ts";
import { imageLimit, readsImages } from "./vision.ts";
import { contextWindow } from "./windows.ts";

for (const ref of ["cerebras/inkling-2-small", "cerebras/inkling-2-small#high", "CEREBRAS/INKLING-2-SMALL"]) {
  test(`${ref} has conservative context and vision metadata without a universal image cap`, () => {
    assert.equal(contextWindow(ref), 65_536);
    assert.equal(readsImages(ref), true);
    assert.equal(imageLimit(ref), undefined);
  });
}

for (const ref of [
  "cerebras/inkling-2-small-preview",
  "cerebras/inkling-2-small:latest",
  "cerebras/inkling-2-smaller",
  "cerebras/acme/inkling-2-small",
  "acme/inkling-2-small",
  "inkling-2-small",
]) {
  test(`${ref} does not inherit Cerebras Inkling metadata`, () => {
    assert.equal(contextWindow(ref), undefined);
    assert.equal(readsImages(ref), undefined);
    assert.equal(imageLimit(ref), undefined);
  });
}

for (const effort of ["", "#high"]) {
  test(`Inkling preflight refuses oversized input and preserves images and tool reasoning${effort}`, async () => {
    const home = tempDir("apx-inkling-");
    try {
      const sent: Array<Record<string, unknown>> = [];
      const llm = createLlm({
        providers: () => [
          { id: "cerebras", transport: "openai-chat", base_url: "https://example.com", key: "none", models: [] },
        ],
        secrets: createSecrets(home.path, "file", {}),
        firstByteMs: 5_000,
        media: () => ({ mime: "image/png", data: "AAAA" }),
        fetchImpl: async (url, init) => {
          assert.equal(String(url), "https://example.com/chat/completions");
          sent.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify({ choices: [{ message: { content: "Fits" }, finish_reason: "stop" }] }));
        },
      });
      const request = {
        models: [`cerebras/inkling-2-small${effort}`],
        messages: [{ role: "user" as const, content: "x".repeat(70_000 * 4) }],
        tools: [],
        signal: new AbortController().signal,
      };
      await assert.rejects(
        llm.complete(request),
        (error: unknown) => error instanceof ProviderError && error.kind === "context",
      );
      assert.equal(sent.length, 0, "an oversized unknown-tier request never reaches inference");
      const assistant = {
        role: "assistant" as const,
        content: "",
        reasoning: "Inspect the picture",
        tool_calls: [{ id: "call_1", type: "function" as const, function: { name: "inspect", arguments: "{}" } }],
      };
      const result = await llm.complete({
        ...request,
        messages: [
          { role: "user", content: "Describe", images: [{ media_id: "med_1", mime: "image/png" }] },
          assistant,
          { role: "tool", tool_call_id: "call_1", content: "Picture inspected" },
        ],
        tools: [
          { type: "function", function: { name: "inspect", description: "Inspect", parameters: { type: "object" } } },
        ],
      });
      assert.equal(result.model, "cerebras/inkling-2-small");
      assert.equal(result.message.content, "Fits");
      assert.equal(sent.length, 1);
      assert.equal(sent[0]?.model, "inkling-2-small");
      const messages = sent[0]?.messages as unknown[];
      assert.deepEqual(messages[0], {
        role: "user",
        content: [
          { type: "text", text: "Describe" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        ],
      });
      assert.deepEqual(messages[1], assistant, "replay preserves complete assistant reasoning and tool calls");
      assert.deepEqual(sent[0]?.tools, [
        { type: "function", function: { name: "inspect", description: "Inspect", parameters: { type: "object" } } },
      ]);
    } finally {
      await home.remove();
    }
  });
}
