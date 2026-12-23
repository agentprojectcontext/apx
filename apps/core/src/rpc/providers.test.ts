import assert from "node:assert/strict";
import { test } from "node:test";
import { createRefusedKeys } from "../providers/refused-keys.ts";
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
    createRefusedKeys({ current: () => undefined, onChange: () => {} }),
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

test("a refused key is listed as such, without its value, until another key or address is given", () => {
  const values = new Map([["acme", "fake-old-key-1111"]]);
  const entry = (base_url: string): ProviderEntry & { builtin: boolean } => ({
    id: "acme",
    transport: "openai-chat",
    base_url,
    key: "secret://acme",
    models: [],
    builtin: false,
  });
  let kept = entry("https://acme.test/v1");
  let told = 0;
  const keys = createRefusedKeys({ current: () => values.get("acme"), onChange: () => told++ });
  const handlers = providerHandlers(
    {
      all: () => [kept],
      set: (_id: string, p: Omit<ProviderEntry, "id">) => {
        kept = { ...entry(p.base_url), ...p };
      },
    } as unknown as ProviderRegistry,
    {
      set: (name: string, value: string) => values.set(name, value),
      has: () => true,
      resolve: () => values.get("acme"),
    } as unknown as Secrets,
    { login: {} as never, v1Home: "" },
    keys,
  );
  const listed = () => handlers["providers.list"]().providers[0];
  const set = (base_url: string, api_key?: string) =>
    handlers["providers.set"]({
      id: "acme",
      provider: { label: "Acme", preset: "custom", transport: "openai-chat", base_url },
      ...(api_key ? { api_key } : {}),
    });
  assert.equal(listed()?.key_refused, undefined);
  keys.refused("acme", "fake-old-key-1111");
  assert.equal(listed()?.key_refused, true);
  assert.ok(!JSON.stringify(listed()).includes("fake-old-key"));

  set("https://acme.test/v1/");
  assert.equal(listed()?.key_refused, true, "saving anything else keeps the mark");
  set("https://acme.test/v1", "fake-new-key-2222");
  assert.equal(listed()?.key_refused, undefined);
  assert.equal(told, 2, "the panel hears both changes");

  keys.refused("acme", "fake-new-key-2222");
  set("https://other.test/v1");
  assert.equal(listed()?.key_refused, undefined, "another address may take the same key");
});
