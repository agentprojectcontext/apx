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

const retiredIds = [
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
  "gemini-4-argon",
];
for (const [index, retired] of retiredIds.entries()) {
  const neighbors = [
    "gemini-3.1-flash-lite",
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
    "gemini-4-carbon",
    "gemini-4-neon",
    "gemini-4-hydrogen",
    `${retired}-custom`,
    `acme/${retired}`,
    `${retired}:free`,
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
        { ...config, id: "renamed-google", base_url: index % 2 === 0 ? official : `${official}/` },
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
      let discoveredModels = models;
      const catalog = createCatalog({
        store,
        secrets: createSecrets(home.path, "file", {}),
        providers: () => providers,
        home: home.path,
        fetchImpl: (async () => {
          calls++;
          if (offline) throw new Error("offline fixture");
          return new Response(JSON.stringify({ data: discoveredModels.map((m) => ({ id: `models/${m.id}` })) }));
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
        assert.ok(
          engine?.models.some((m) => m.id === engine.starter && m.chat),
          `${mode}: eligible starter`,
        );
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
      discoveredModels = models.filter((m) => m.id === retired);
      store.settings.set(
        "catalog.v2:renamed-google",
        JSON.stringify({ ...JSON.parse(previous), models: discoveredModels }),
      );
      for (const refresh of [false, true]) {
        const onlyRetired = (await catalog.list(refresh)).find((e) => e.id === "renamed-google");
        assert.deepEqual(
          onlyRetired?.models.map(({ id, chat }) => ({ id, chat })),
          [{ id: retired, chat: false }],
        );
        assert.equal(onlyRetired?.starter, undefined, "no starter when the only model is retired");
      }
    } finally {
      db.close();
      await home.remove();
    }
  });
}
