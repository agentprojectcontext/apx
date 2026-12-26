// Copying the owner's session of a site: a browser that cannot be read does not hide the login another one has.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApxClient } from "@apx/protocol/client";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

test("one unreadable browser is skipped, and is named when no other has the session", async (t) => {
  const llm = scriptedLlm((req, { afterTool, said }) =>
    afterTool
      ? say(String(req.messages.findLast((m) => m.role === "tool")?.content))
      : callTool("c1", "browser_use_my_login", { domain: said }),
  );
  const env = await startCore({ llm });
  const desktop = await new ApxClient({ url: env.core.url }).connect("node", ["browser"]);
  t.after(async () => {
    desktop.close();
    await env.core.close();
    await env.cleanup();
  });
  const imported: unknown[] = [];
  desktop.onRequest(async (method, params) => {
    const { source } = params as { source?: string };
    if (method === "browser.cookie_sources")
      return {
        sources: [
          { id: "firefox:old", browser: "firefox", profile: "old", family: "firefox" },
          { id: "zen:main", browser: "zen", profile: "main", family: "firefox" },
        ],
      };
    if (method === "browser.cookie_domains") {
      if (source === "firefox:old") throw new Error("unable to open database file");
      return { domains: [{ domain: "acme.com", count: 4 }] };
    }
    if (method === "browser.import_cookies") {
      imported.push(source);
      return { imported: 4, skipped: 0, failed: 0 };
    }
    return { ok: true, tabs: [] };
  });
  const ask = async (domain: string) => {
    await env.client.call("threads.send", { thread: "home", text: domain });
    const card = await waitFor(() => env.core.store.inputs.pending("home")[0], "the approval card");
    await env.client.call("runs.respond", { input: card.id, decision: "approve" });
    await env.settle("home");
    return JSON.stringify(env.core.store.messages.list("home", 1));
  };
  assert.match(await ask("acme.com"), /copied 4 cookies for acme\.com from zen \(main\)/);
  assert.deepEqual(imported, ["zen:main"]);
  assert.match(await ask("northwind.com"), /could not read firefox \(old\)/);
});
