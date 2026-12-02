import assert from "node:assert/strict";
import { test } from "node:test";
import type { ServiceSettings } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createServices } from "./registry.ts";

const ollama = (label: string): ServiceSettings => ({
  kind: "embedding",
  dialect: "ollama-embed",
  label,
  base_url: "http://127.0.0.1:11434",
  model: "nomic-embed-text",
  enabled: true,
  needs_key: false,
});

async function fixture() {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  let at = Date.parse("2026-12-02T10:00:00Z");
  let down = true;
  let calls = 0;
  const warnings: Array<Record<string, unknown>> = [];
  const log = {
    info() {},
    error() {},
    warn: (f: Record<string, unknown>, m: string) => void (m.startsWith("media service failed") && warnings.push(f)),
  };
  const services = createServices({
    store: env.core.store,
    secrets: env.core.secrets,
    home: env.home,
    log,
    now: () => at,
    fetch: async () => {
      calls++;
      if (down) throw new DOMException("The operation timed out", "TimeoutError");
      return new Response(JSON.stringify({ embeddings: [[1, 2]] }));
    },
  });
  services.set("local", ollama("Ollama"));
  return {
    env,
    services,
    warnings,
    calls: () => calls,
    advance: (ms: number) => {
      at += ms;
    },
    up: () => {
      down = false;
    },
  };
}
const embed = (s: ReturnType<typeof createServices>) => s.embed(["hi"], new AbortController().signal);

test("a lone embedding service that timed out is not asked again until its backoff ends, and the wait grows", async () => {
  const f = await fixture();
  try {
    await assert.rejects(embed(f.services));
    assert.equal(f.calls(), 1);
    await assert.rejects(embed(f.services), /not reachable/);
    assert.equal(f.calls(), 1, "no second timeout inside the backoff");
    f.advance(31_000);
    await assert.rejects(embed(f.services));
    assert.equal(f.calls(), 2);
    assert.equal(f.warnings.length, 1, "the same failure a minute apart is told once");
    f.advance(31_000 + 60_000);
    await assert.rejects(embed(f.services), /not reachable/);
    assert.equal(f.calls(), 2, "after two failures the wait is at least two minutes");
    f.advance(5 * 60_000);
    await assert.rejects(embed(f.services));
    assert.equal(f.calls(), 3);
    assert.equal(f.warnings.length, 2);
    assert.equal(f.warnings[1]?.repeated, 1, "and says how many were held back");
    f.advance(5 * 60_000);
    await assert.rejects(embed(f.services), /not reachable/);
    assert.equal(f.calls(), 3, "after three failures it is at least eight minutes");
  } finally {
    await f.env.core.close();
    await f.env.cleanup();
  }
});

test("a service that answers again is used at once after its backoff, and its failures start over", async () => {
  const f = await fixture();
  try {
    await assert.rejects(embed(f.services));
    f.up();
    f.advance(31_000);
    assert.equal((await embed(f.services)).vectors.length, 1);
  } finally {
    await f.env.core.close();
    await f.env.cleanup();
  }
});
