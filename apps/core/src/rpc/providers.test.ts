import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderEntry, ProviderRegistry } from "../providers/registry.ts";
import type { Secrets } from "../secrets.ts";
import { providerHandlers } from "./providers.ts";

test("signing in to OpenRouter again keeps the old key until the new one lands", async () => {
  const kept = new Map([["openrouter", "fake-old-key"]]);
  const saved: Array<Omit<ProviderEntry, "id"> | null> = [];
  const refusals = [new Error("OpenRouter refused the sign-in (403)")];
  const handlers = providerHandlers(
    {
      all: () => [
        {
          id: "openrouter",
          transport: "openai-chat",
          base_url: "https://openrouter.test/v1",
          key: "secret://openrouter",
          models: ["acme/model-1"],
          builtin: false,
        },
      ],
      set: (_id: string, p: Omit<ProviderEntry, "id"> | null) => saved.push(p),
    } as unknown as ProviderRegistry,
    { set: (name: string, value: string) => kept.set(name, value) } as unknown as Secrets,
    { login: {} as never, v1Home: "" },
    {
      start: () => ({ url: "https://openrouter.test/auth" }),
      finish: async () => {
        const refused = refusals.shift();
        if (refused) throw refused;
        return "fake-new-key";
      },
    },
  );
  handlers["openrouter.connect"]({ callback: "http://127.0.0.1/oauth/openrouter" });
  assert.equal(kept.get("openrouter"), "fake-old-key");
  await assert.rejects(Promise.resolve(handlers["openrouter.finish"]({ code: "c", state: "s" })), /refused/);
  assert.equal(kept.get("openrouter"), "fake-old-key");
  assert.equal(saved.length, 0);
  await handlers["openrouter.finish"]({ code: "c", state: "s" });
  assert.equal(kept.get("openrouter"), "fake-new-key");
  assert.equal(saved[0]?.key, "secret://openrouter");
  assert.deepEqual(saved[0]?.models, ["acme/model-1"]);
});
