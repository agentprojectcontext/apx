import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import type { ProviderConfig } from "../config.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { NO_KEY } from "../providers/llm.ts";
import { createSecrets } from "../secrets.ts";
import { tempDir } from "../testkit/platform.ts";
import { createCatalog } from "./catalog.ts";
import { modelSettings } from "./choice.ts";

const retiredIds = ["gemini-3.1-flash-lite-preview", "gemini-4-argon"];
for (const retired of retiredIds) {
  const neighbors = [
    "gemini-3.1-flash-lite",
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-4-carbon",
    "gemini-4-neon",
    "gemini-4-hydrogen",
    "gemini-4-argon-custom",
    "acme/gemini-4-argon",
    "gemini-4-argon:free",
    `${retired}-custom`,
    `acme/${retired}`,
  ];
  const models = [...retiredIds, ...neighbors].map((id) => ({ id, name: id, chat: true }));
  const official = "https://generativelanguage.googleapis.com/v1beta/openai";

  test(`Gemini retirement of ${retired} covers discovery, cache and offline refresh without rewriting saved state`, async () => {
    const home = tempDir("apx-gemini-retirement-");
    const db = openDb(home.path);
    try {
      const store = createStore(db, createBus());
      const config = { transport: "openai-chat" as const, key: NO_KEY, models: [] };
      const providers: ProviderConfig[] = [
        { ...config, id: "renamed-google", base_url: retired === "gemini-4-argon" ? official : `${official}/` },
        { ...config, id: "gemini", base_url: "https://gateway.example.com/v1" },
        { ...config, id: "configured", base_url: official, models: [retired] },
        { ...config, id: "local", base_url: official, local: true, models: [retired] },
        { ...config, id: "other-path", base_url: `${official}/proxy` },
      ];
      const previous = JSON.stringify({
        id: "renamed-google",
        kind: "provider",
        label: "Gemini API",
        available: true,
        models,
        fetched_at: new Date().toISOString(),
        starter: retired,
      });
      store.settings.set("catalog.v2:renamed-google", previous);
      const agent = {
        id: "existing",
        name: "Existing",
        kind: "agent" as const,
        role: "Helper",
        browser_profile: "incognito" as const,
        model_choice: { model: `renamed-google/${retired}`, router: false },
      };
      store.agents.upsert(agent);
      const settings = modelSettings(store);
      const router = { rules: [], chain: [`renamed-google/${retired}`] };
      settings.save({ default: agent.model_choice, router });
      let offline = false;
      let calls = 0;
      const catalog = createCatalog({
        store,
        secrets: createSecrets(home.path, "file", {}),
        providers: () => providers,
        home: home.path,
        fetchImpl: (async () => {
          calls++;
          if (offline) throw new Error("offline fixture");
          return new Response(JSON.stringify({ data: models.map((m) => ({ id: `models/${m.id}` })) }));
        }) as typeof fetch,
        harnessLists: { claude: async () => models, codex: async () => [] },
        acpList: async () => models,
      });
      for (const mode of ["cached", "offline", "discovered", "recached"]) {
        offline = mode === "offline";
        const engines = await catalog.list(mode === "offline" || mode === "discovered");
        const engine = engines.find((e) => e.id === "renamed-google");
        assert.equal(engine?.models.find((m) => m.id === retired)?.chat, false, mode);
        for (const id of retiredIds) {
          assert.equal(engine?.models.find((m) => m.id === id)?.chat, false, `${mode}: ${id}`);
          assert.notEqual(engine?.starter, id, mode);
        }
        for (const id of neighbors) assert.equal(engine?.models.find((m) => m.id === id)?.chat, true, `${mode}: ${id}`);
        for (const id of ["gemini", "configured", "local", "other-path", "claude", "acp:opencode"])
          assert.equal(
            engines.find((e) => e.id === id)?.models.find((m) => m.id === retired)?.chat,
            true,
            `${mode}: ${id}`,
          );
        assert.deepEqual(store.agents.get(agent.id)?.model_choice, agent.model_choice);
        assert.deepEqual(settings.router(), router);
        assert.deepEqual(settings.defaultChoice(), agent.model_choice);
        if (mode === "cached" || mode === "offline")
          assert.equal(store.settings.get("catalog.v2:renamed-google"), previous);
        if (mode === "offline") assert.match(engine?.detail ?? "", /could not refresh/);
      }
      assert.ok(calls > 0);
      store.settings.set(
        "catalog.v2:renamed-google",
        JSON.stringify({
          ...JSON.parse(previous),
          models: models.filter((m) => m.id === retired),
        }),
      );
      const onlyRetired = (await catalog.list()).find((e) => e.id === "renamed-google");
      assert.equal(onlyRetired?.models[0]?.chat, false);
      assert.equal(onlyRetired?.starter, undefined, "a cached starter cannot offer the only retired model");
    } finally {
      db.close();
      await home.remove();
    }
  });
}
