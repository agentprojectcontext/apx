import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`Home keeps mail checks silent and real alerts visible at ${width}px`, async ({ page }, info) => {
    const env = await startCore({
      llm: scriptedLlm((_req, { said }) =>
        say(said.includes("signature") ? "Acme needs your signature today." : "SKIP"),
      ),
    });
    try {
      await env.client.call("setup.finish", {});
      await page.setViewportSize({ width, height: 850 });
      await page.goto(env.core.url);
      await expect(page.getByRole("textbox", { name: /^Escribile a/ })).toBeVisible();
      const check = (text: string) =>
        env.core.engine.admit({
          thread_id: "home",
          agent_id: "superagent",
          trigger: "system",
          origin: { kind: "mail", count: 1 },
          text,
        });
      const quiet = check("An automatic receipt arrived.");
      await env.settle("home");
      await expect(page.locator(".transcript .quietmark")).toHaveCount(0);
      await expect(page.locator(".transcript .turn__skills")).toHaveCount(0);
      const empty = env.core.store.messages.ofRun("home", quiet.id)[0];
      expect(empty).toBeDefined();
      await expect(page.locator(`[data-msg="${empty?.id}"]`)).toHaveCount(0);
      // Recreate a record written by an older core without changing or deleting the original history.
      if (!empty) throw new Error("Missing quiet run record");
      env.core.store.messages.update({
        ...empty,
        parts: [
          { type: "skills", engine: "", loaded: ["brief"], strong: [], hinted: [], scored: [] },
          { type: "text", text: "SKIP" },
        ],
      });
      await page.reload();
      await expect(page.getByRole("textbox", { name: /^Escribile a/ })).toBeVisible();
      await expect(page.locator(".transcript .quietmark")).toHaveCount(0);
      await expect(page.locator(".transcript .turn__skills")).toHaveCount(0);
      const alert = check("A client needs a signature.");
      await expect.poll(() => env.core.store.runs.get(alert.id)?.state).toBe("completed");
      await expect(page.locator(".transcript").getByText("Acme needs your signature today.")).toBeVisible();
      const next = check("Another automatic receipt arrived.");
      await expect.poll(() => env.core.store.runs.get(next.id)?.state).toBe("completed");
      await expect(page.locator(".transcript .quietmark")).toHaveCount(0);
      await expect(page.locator(".transcript").getByText("Acme needs your signature today.")).toBeVisible();
      await page.screenshot({ path: info.outputPath(`mail-home-${width}.png`) });
      await page.reload();
      await expect(page.locator(".transcript").getByText("Acme needs your signature today.")).toBeVisible();
      await expect(page.locator(".transcript .quietmark")).toHaveCount(0);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
