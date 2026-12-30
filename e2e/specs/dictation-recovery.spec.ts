import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const scenario of ["away", "reload", "retry", "stalled", "lost receipt", "discard"]) {
  test(`send dictation without partials: ${scenario}`, async ({ page }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Received")) });
    const finish = Promise.withResolvers<void>();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await env.client.call("setup.finish", {});
      const other = await env.client.call("threads.create", {
        kind: "loose",
        agent_id: "superagent",
        title: "Another",
      });
      await page.addInitScript(() => {
        if (!navigator.mediaDevices) return;
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          const tone = ctx.createOscillator();
          const out = ctx.createMediaStreamDestination();
          tone.connect(out);
          tone.start();
          await ctx.resume();
          return out.stream;
        };
      });
      await page.route("**/rpc/media.listen", (route) =>
        route.fulfill({ json: { ok: true, result: { live: false, text: "" } } }),
      );
      let attempts = 0;
      let retrying = false;
      await page.route("**/rpc/media.transcribe", async (route) => {
        ++attempts;
        if (!retrying) await finish.promise;
        const fail = scenario === "retry" && !retrying;
        await route
          .fulfill({ json: { ok: true, result: { text: fail ? "" : "café", service: "fixture" } } })
          .catch(() => {});
      });
      if (scenario === "lost receipt")
        await page.route("**/rpc/threads.send", async (route) => {
          const response = await route.fetch();
          if (!retrying)
            return route.fulfill({
              json: { ok: false, error: { code: "unavailable", message: "Receipt unavailable" } },
            });
          await route.fulfill({ response });
        });
      if (scenario === "stalled") await page.clock.install();
      await page.goto(`${env.core.url}/?lang=es#thread=home`);
      const box = page.locator(".chat__composer");
      const field = box.locator("textarea");
      const sent = (id = "home") => env.core.store.messages.list(id, 20).filter((m) => m.author.kind === "user");
      await field.fill("Traé");
      await field.evaluate((el) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(["content"], "nota.txt", { type: "text/plain" }));
        el.dispatchEvent(new DragEvent("drop", { dataTransfer, cancelable: true, bubbles: true }));
      });
      await expect(box.locator(".attchip:not(.is-loading)")).toBeVisible();
      await box.getByRole("button", { name: "Dictar", exact: true }).click();
      await expect(box.locator(".composer__time")).not.toHaveText("0:00");
      await expect(field).toHaveValue("Traé");
      await box.getByRole("button", { name: "Enviar", exact: true }).click();
      await expect.poll(() => attempts).toBeGreaterThan(0);
      const change = async (id: string) =>
        page.evaluate((chat) => {
          location.hash = `thread=${chat}`;
        }, id);
      await change(other.id);
      await expect(field).toHaveValue("");
      await field.fill("otro borrador");
      if (scenario === "away") {
        finish.resolve();
        await expect.poll(() => sent().length).toBe(1);
      }
      if (scenario === "reload") await page.reload();
      await change("home");
      if (scenario !== "away") {
        await expect(field).toHaveValue("Traé");
        await expect(box.locator(".attchip")).toHaveCount(1);
        if (scenario === "discard") {
          await box.getByRole("button", { name: "Descartar dictado" }).click();
          finish.resolve();
          await page.reload();
          await expect(field).toHaveValue("Traé");
          await expect(box.locator(".dictation-status")).toHaveCount(0);
          expect(sent()).toHaveLength(0);
          return;
        }
        if (scenario === "stalled") await page.clock.fastForward(31_000);
        else finish.resolve();
      }
      if (scenario === "retry" || scenario === "stalled" || scenario === "lost receipt") {
        const retry = box.getByRole("button", { name: "Reintentar" });
        await expect(retry).toBeVisible();
        if (scenario === "retry") {
          expect(sent()).toHaveLength(0);
          for (const width of [390, 1280]) {
            await page.setViewportSize({ width, height: 800 });
            await box.screenshot({ path: info.outputPath(`retry-${width}.png`) });
            expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
          }
        }
        retrying = true;
        await retry.click();
      }
      await expect.poll(() => sent().length).toBe(1);
      finish.resolve();
      await expect(field).toHaveValue("");
      await expect(box.locator(".dictation-status")).toHaveCount(0);
      await page.reload();
      await expect(page.locator(".transcript").getByText("Received", { exact: true })).toBeVisible();
      expect(sent()).toHaveLength(1);
      expect(sent()[0]?.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Traé café" }));
      expect(sent()[0]?.parts).toContainEqual(expect.objectContaining({ type: "file", name: "nota.txt" }));
      expect(sent(other.id)).toHaveLength(0);
      expect(errors).toEqual([]);
    } finally {
      finish.resolve();
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
