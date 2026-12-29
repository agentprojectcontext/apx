import assert from "node:assert/strict";
import { test } from "node:test";
import { contextWindow } from "./windows.ts";

test("Qwen 3.8 27B uses its documented window without changing other Qwen fallbacks", () => {
  for (const model of ["groq/qwen/qwen3.8-27b", "openrouter/qwen/qwen3.8-27b", "groq/qwen/qwen3.8-27b#high"])
    assert.equal(contextWindow(model), 131_072, model);
  for (const model of ["groq/qwen/qwen3-32b", "groq/qwen/qwen3.8-270b", "groq/qwen/qwen3.8-27b-preview"])
    assert.equal(contextWindow(model), 128_000, model);
});

test("Cerebras Qwen 3.8 uses the Free Trial window when account capacity is unknown", () => {
  for (const model of ["cerebras/qwen-3.8-27b", "cerebras/qwen-3.8-27b#high", "CEREBRAS/QWEN-3.8-27B"])
    assert.equal(contextWindow(model), 65_536, model);
  for (const model of [
    "cerebras/qwen-3.8-27b-preview",
    "cerebras/qwen-3.8-27b:latest",
    "cerebras/qwen-3.8-270b",
    "cerebras/acme/qwen-3.8-27b",
    "acme/qwen-3.8-27b",
    "qwen-3.8-27b",
  ])
    assert.equal(contextWindow(model), 128_000, model);
});

test("Groq ALLaM uses only its exact documented context fallback", () => {
  for (const model of ["groq/allam-2-7b", "groq/allam-2-7b#high", "GROQ/ALLAM-2-7B"])
    assert.equal(contextWindow(model), 4_096, model);
  for (const model of [
    "groq/allam-2-70b",
    "groq/allam-2-7b-preview",
    "groq/allam-2-7b-vision",
    "groq/allam-2-7b:latest",
    "acme/allam-2-7b",
    "groq/acme/allam-2-7b",
  ])
    assert.equal(contextWindow(model), undefined, model);
});

test("Codex Astra uses the documented default, independently of the API and ChatGPT plan", () => {
  for (const ref of ["codex/gpt-6.3-astra", "codex/gpt-6.2-astra#high", "CODEX/GPT-6.3-ASTRA#max"])
    assert.equal(contextWindow(ref), 272_000, ref);
  assert.equal(contextWindow("codex/gpt-6.2-astra"), 272_000);
  assert.equal(contextWindow("chatgpt/gpt-6.2-astra"), 500_000);
  assert.equal(contextWindow("codex/gpt-6.2-sol"), 500_000);
  assert.equal(contextWindow("openai/gpt-6.2-astra"), 1_050_000);
  assert.equal(contextWindow("codex/gpt-6.3-astra-preview"), undefined);
  assert.equal(contextWindow("codex/acme/gpt-6.3-astra"), undefined);
});

test("Astra 6.3 API windows apply only to documented API refs, independently of Codex", () => {
  for (const model of [
    "openai/gpt-6.3-astra",
    "openai/gpt-6.3-astra#high",
    "OPENAI/GPT-6.3-ASTRA",
    "openrouter/openai/gpt-6.3-astra",
    "openrouter/openai/gpt-6.3-astra#max",
    "openrouter/openai/gpt-6.3-astra:batch",
  ])
    assert.equal(contextWindow(model), 1_050_000, model);
  for (const model of [
    "chatgpt/gpt-6.3-astra",
    "zen/gpt-6.3-astra",
    "opencode/opencode/gpt-6.3-astra",
    "acme/gpt-6.3-astra",
    "gpt-6.3-astra",
    "openai/gpt-6.3-astra-preview",
    "openai/gpt-6.3-astra:batch",
    "openrouter/openai/gpt-6.3-astra:free",
    "openai/gpt-6.3-astra2",
    "openai/gpt-6.3-sol",
  ])
    assert.equal(contextWindow(model), undefined, model);
});

test("Gemini Helium's documented context fallback applies only to its Gemini API model ref", () => {
  const canonical = "gemini/gemini-helium";
  const base_url = "https://generativelanguage.googleapis.com/v1beta/openai";
  const official = () => ({ transport: "openai-chat" as const, base_url });
  assert.equal(contextWindow(canonical, official), 1_048_576);
  assert.equal(contextWindow(`${canonical}#high`, official), 1_048_576);
  assert.equal(contextWindow(canonical.toUpperCase(), official), 1_048_576);
  assert.equal(contextWindow(canonical), undefined);
  for (const url of [
    "https://gateway.example/v1",
    "https://generativelanguage.googleapis.com.example/v1beta/openai",
    "https://generativelanguage.googleapis.com/v1beta/other",
    "http://generativelanguage.googleapis.com/v1beta/openai",
  ]) {
    assert.equal(
      contextWindow(canonical, () => ({ ...official(), base_url: url })),
      undefined,
      url,
    );
  }
  assert.equal(
    contextWindow(canonical, () => ({ ...official(), transport: "anthropic-messages" })),
    undefined,
  );
  for (const model of [
    "gemini-helium",
    "gemini/gemini-helium-preview",
    "gemini/gemini-helium:latest",
    "gemini/gemini-helium2",
    "gemini/google/gemini-helium",
    "google/gemini-helium",
    "openrouter/google/gemini-helium",
    "acme/gemini-helium",
  ]) {
    assert.equal(contextWindow(model, official), undefined, model);
  }
  assert.equal(contextWindow("gemini/gemini-4-helium"), 1_048_576, "existing numbered-family fallback");
});

test("known model families report their context window; unknown ones do not invent one", () => {
  assert.equal(contextWindow("anthropic/claude-sonnet-4-5"), 200_000);
  assert.equal(contextWindow("google/gemini-2.5-pro"), 1_048_576);
  assert.equal(contextWindow("openai/gpt-4o-mini"), 128_000);
  assert.equal(contextWindow("openai/o3"), 128_000);
  assert.equal(contextWindow("gemini/gemini-4-argon"), 1_048_576);
  assert.equal(contextWindow("gemini/gemini-flash-latest"), 1_048_576);
  assert.equal(contextWindow("anthropic/claude-sonnet-5-5"), 1_000_000);
  assert.equal(contextWindow("acme/house-model"), undefined);
});

test("GPT-6 API windows differ from the Codex and ChatGPT plan defaults", () => {
  for (const model of ["gpt-6-astra", "gpt-6-luna", "gpt-6-sol", "gpt-6.1-sol", "gpt-6.1-terra"]) {
    assert.equal(contextWindow(`openai/${model}`), 1_050_000, model);
    assert.equal(contextWindow(`openrouter/openai/${model}`), 1_050_000, model);
    assert.equal(contextWindow(`codex/${model}`), 500_000, model);
    assert.equal(contextWindow(`chatgpt/${model}#high`), 500_000, model);
  }
  assert.equal(contextWindow("openai/gpt-5.4"), 400_000);
  assert.equal(contextWindow("openai/gpt-60"), undefined);
});

test("GPT-5.6 Sol has its documented API window without changing other GPT-5 models", () => {
  for (const model of ["openai/gpt-5.6-sol", "openrouter/openai/gpt-5.6-sol", "openai/gpt-5.6-sol#high"]) {
    assert.equal(contextWindow(model), 1_050_000, model);
  }
  assert.equal(contextWindow("openai/gpt-5.6-solstice"), 400_000);
  assert.equal(contextWindow("openai/gpt-5.4"), 400_000);
  for (const model of ["openai/gpt-6-terra", "openai/gpt-6.1-astra", "openai/gpt-6.1-luna"]) {
    assert.equal(contextWindow(model), undefined, model);
  }
});

test("GPT-5.6 Luna and Terra windows apply only to exact OpenAI API refs", () => {
  for (const name of ["gpt-5.6-luna", "gpt-5.6-terra"]) {
    for (const model of [`openai/${name}`, `openai/${name}#high`, `OPENAI/${name.toUpperCase()}`])
      assert.equal(contextWindow(model), 1_050_000, model);
    for (const model of [
      `chatgpt/${name}`,
      `codex/${name}#high`,
      `openrouter/openai/${name}`,
      `acme/${name}`,
      name,
      `openai/acme/${name}`,
      `openai/${name}-preview`,
      `openai/${name}:latest`,
      `openai/${name}2`,
    ])
      assert.equal(contextWindow(model), 400_000, model);
  }
});

test("only the exact GPT-5.5 and Terra API refs at verified OpenRouter and Zen endpoints use 1,050,000", () => {
  const provider = (base_url: string) => ({ base_url, transport: "openai-chat" as const });
  for (const [prefix, bases] of [
    ["openrouter/openai", ["https://openrouter.ai/api/v1"]],
    ["zen", ["https://opencode.ai/zen/v1", "https://opencode.ai/inference/openai/v1"]],
  ] as const) {
    for (const name of ["gpt-5.5", "gpt-5.6-terra"]) {
      const ref = `${prefix}/${name}`;
      assert.equal(contextWindow(ref), 400_000, ref);
      for (const base of bases) {
        assert.equal(
          contextWindow(ref, () => provider(base)),
          1_050_000,
          `${ref} at ${base}`,
        );
        assert.equal(
          contextWindow(`${ref}#high`, () => provider(`${base}/`)),
          1_050_000,
        );
      }
      const base = bases[0];
      for (const other of [
        "https://gateway.example/v1",
        "https://opencode.ai/inference/v1",
        "https://opencode.ai/inference/go/openai/v1",
        "https://opencode.ai/inference/anthropic/v1",
        base.replace("https:", "http:"),
        base.replace(/(\.ai)(\/)/, "$1.example$2"),
        base.replace("https://", "https://user@"),
        `${base}/other`,
        `${base}?route=other`,
        `${base}#other`,
      ]) {
        assert.equal(
          contextWindow(ref, () => provider(other)),
          400_000,
          `${ref} at ${other}`,
        );
      }
      assert.equal(
        contextWindow(ref, () => ({ ...provider(base), transport: "chatgpt-responses" })),
        400_000,
      );
      for (const other of [
        `${ref}:batch`,
        `${ref}-preview`,
        `${ref}#alias#high`,
        `${prefix}/${name.toUpperCase()}`,
        `${prefix}/acme/${name}`,
        `acme/${name}`,
      ]) {
        assert.equal(
          contextWindow(other, () => provider(base)),
          400_000,
          other,
        );
      }
    }
    assert.equal(
      contextWindow(`${prefix}/gpt-5.6-luna`, () => provider(bases[0])),
      400_000,
    );
    assert.equal(
      contextWindow(`${prefix}/gpt-5.6-sol`, () => provider(bases[0])),
      1_050_000,
    );
  }
  for (const prefix of ["openai", "chatgpt", "codex", "openrouter"]) {
    assert.equal(
      contextWindow(`${prefix}/gpt-5.5`, () => provider("https://openrouter.ai/api/v1")),
      400_000,
    );
  }
});

test("Voxtral Small gets the 32,768-token window only at the global OpenRouter chat endpoint", () => {
  const ref = "openrouter/mistralai/voxtral-small-24b-2507";
  const base = "https://openrouter.ai/api/v1";
  const provider = (base_url: string) => ({ base_url, transport: "openai-chat" as const });
  assert.equal(
    contextWindow(ref, () => provider(base)),
    32_768,
  );
  assert.equal(
    contextWindow(`${ref}#high`, () => provider(`${base}/`)),
    32_768,
  );
  assert.equal(contextWindow(ref), undefined);
  for (const otherBase of [
    "https://eu.openrouter.ai/api/v1",
    "https://us.openrouter.ai/api/v1",
    "https://gateway.example/v1",
    "https://openrouter.ai.example/api/v1",
    "https://user@openrouter.ai/api/v1",
    "http://openrouter.ai/api/v1",
    `${base}/other`,
    `${base}?route=other`,
    `${base}#other`,
  ]) {
    assert.equal(
      contextWindow(ref, () => provider(otherBase)),
      undefined,
      otherBase,
    );
  }
  assert.equal(
    contextWindow(ref, () => ({ ...provider(base), transport: "chatgpt-responses" })),
    undefined,
  );
  for (const otherRef of [
    `${ref}-preview`,
    `${ref}:free`,
    `${ref}#alias#high`,
    ref.toUpperCase(),
    "openrouter/voxtral-small-24b-2507",
    "mistral/voxtral-small-24b-2507",
    "acme/mistralai/voxtral-small-24b-2507",
  ]) {
    assert.equal(
      contextWindow(otherRef, () => provider(base)),
      undefined,
      otherRef,
    );
  }
  assert.equal(
    contextWindow("openrouter/mistralai/mistral-small", () => provider(base)),
    128_000,
  );
});

test("documented Claude 4 windows preserve older and unrelated variants", () => {
  for (const model of ["claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-sonnet-4-6"]) {
    assert.equal(contextWindow(`anthropic/${model}`), 1_000_000, model);
    assert.equal(contextWindow(`anthropic/${model}-20260101#high`), 1_000_000, model);
  }
  for (const model of [
    "claude-opus-4-5",
    "claude-sonnet-4-5",
    "claude-haiku-4-5",
    "claude-sonnet-4-8",
    "claude-opus-4-60",
  ]) {
    assert.equal(contextWindow(`anthropic/${model}`), 200_000, model);
  }
});

test("Gemma 4 windows distinguish small and medium models, including local tags", () => {
  for (const model of [
    "google/gemma-4-26b-a4b-it",
    "google/gemma-4-31b-it",
    "ollama/gemma4:31b",
    "ollama/gemma4:26b-a4b",
    "google/gemma-4-12b-it",
  ]) {
    assert.equal(contextWindow(model), 262_144, model);
  }
  for (const model of ["google/gemma-4-e2b-it", "ollama/gemma4:e4b"]) {
    assert.equal(contextWindow(model), 131_072, model);
  }
  assert.equal(contextWindow("ollama/gemma4:unknown"), undefined);
  assert.equal(contextWindow("google/gemma-40-31b"), undefined);
});

test("GPT-OSS windows are known without assuming vision support", () => {
  for (const model of ["groq/openai/gpt-oss-120b", "groq/openai/gpt-oss-20b", "ollama/gpt-oss:20b"]) {
    assert.equal(contextWindow(model), 131_072, model);
  }
});
