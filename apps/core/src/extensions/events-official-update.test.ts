import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { tempDir } from "../testkit/platform.ts";
import { readArchive } from "./package.ts";
import { catalogOf, zipFiles } from "./zip.test-support.ts";

const CATALOG = "https://catalog.example.com/index.json";
const archive = (version: string, source: string) =>
  zipFiles({
    "apx-extension.json": JSON.stringify({
      id: "northwind",
      name: "Northwind",
      version,
      events: [{ name: "completed", description: "A cycle completed" }],
    }),
    "README.md": "Northwind dishwasher notices.",
    ...(source ? { "NOTES.md": source } : {}),
  });

test("an official update to new download addresses keeps the owner's notices on", async () => {
  const v1 = archive("1.0.0", "");
  const v2 = archive("1.1.0", "Faster status reads.");
  const urls = new Map([
    ["https://dl.example.com/northwind/1.0.0.apxext", v1],
    ["https://dl.example.com/northwind/1.1.0.apxext", v2],
  ]);
  const official = [v1, v2].map((b) => {
    const p = readArchive(b);
    return { id: p.manifest.id, version: p.manifest.version, hash: p.hash };
  });
  const home = tempDir("apx-events-official-");
  const env = await startCore({
    llm: scriptedLlm(() => say("ok")),
    home: home.path,
    marketplaceIndex: CATALOG,
    extensionFetch: (async (url: string | URL) => {
      const body = String(url) === CATALOG ? catalogOf(official) : urls.get(String(url));
      return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
    }) as typeof fetch,
  });
  try {
    const first = await env.client.call("extensions.install", { url: "https://dl.example.com/northwind/1.0.0.apxext" });
    assert.equal(first.provenance, "official");
    await env.client.call("extensions.enable", { id: "northwind", enabled: true });
    await env.client.call("extensions.events_set", { id: "northwind", config: { enabled: true, thread: "home" } });

    const next = await env.client.call("extensions.install", { url: "https://dl.example.com/northwind/1.1.0.apxext" });
    assert.equal(next.version, "1.1.0");
    assert.equal(next.enabled, true);
    const notices = await env.client.call("extensions.events_get", { id: "northwind" });
    assert.equal(notices.config?.enabled, true);
    const told = await env.client.call("extensions.events_emit", {
      extension: "northwind",
      input: { id: "cycle-one", event: "completed", data: { finished: true } },
    });
    assert.equal(told.duplicate, false);
  } finally {
    await env.core.close();
    await env.cleanup();
    await home.remove();
  }
});
