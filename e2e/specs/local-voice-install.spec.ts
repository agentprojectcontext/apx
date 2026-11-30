import type { VoiceStatus } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const scenario of [
  {
    language: "en",
    width: 1280,
    settings: "Voice and calls",
    title: "APX transcription",
    install: "Install now",
    retry: "Retry",
    failure: "Couldn't complete installation.",
    host: "On Northwind",
  },
  {
    language: "es",
    width: 390,
    settings: "Voz y llamadas",
    title: "Transcripción de APX",
    install: "Instalar ahora",
    retry: "Reintentar",
    failure: "No se pudo completar la instalación.",
    host: "En Northwind",
  },
]) {
  test(`installs and retries just APX transcription at ${scenario.width}px in ${scenario.language}`, async ({
    page,
  }) => {
    const env = await startCore({ llm: scriptedLlm(() => say("Hello")) });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("voice.set", { enabled: false, call_engine: "services", calls: true });
      const original = await env.client.call("voice.status", {});
      const { missing: _missing, ...available } = original;
      let status: VoiceStatus = {
        ...available,
        backend: "cpu",
        tier: "light",
        enabled: true,
        installed: false,
        hears_installed: false,
        can_full: false,
      };
      let attempts = 0;
      await page.addInitScript((language) => {
        if (!/^https?:$/.test(location.protocol)) return;
        localStorage.setItem("apx.prefs", JSON.stringify({ language }));
        window.apxDesktop = { coreLocal: false } as typeof window.apxDesktop;
      }, scenario.language);
      await page.route("**/rpc/system.usage", async (route) => {
        const body = await (await route.fetch()).json();
        await route.fulfill({
          json: { ...body, result: { ...body.result, host: { ...body.result.host, name: "Northwind" } } },
        });
      });
      await page.route("**/rpc/voice.status", (route) => route.fulfill({ json: { ok: true, result: status } }));
      await page.route("**/rpc/voice.install", (route) => {
        expect(route.request().postDataJSON()).toEqual({ part: "ears" });
        attempts++;
        status = { ...status, install: { part: "ears", state: "downloading", received: 0, total: 0 } };
        return route.fulfill({ json: { ok: true, result: status } });
      });
      await page.setViewportSize({ width: scenario.width, height: 900 });
      await page.goto(env.core.url);
      await page.keyboard.press("ControlOrMeta+,");
      await page.getByRole("button", { name: scenario.settings, exact: true }).click();
      const card = page.getByRole("listitem").filter({ hasText: scenario.title });
      await expect(card).toContainText(scenario.host);
      await card.getByRole("button", { name: scenario.install }).click();
      const progress = card.getByRole("progressbar");
      await expect(progress).toBeVisible();
      await expect(progress).not.toHaveAttribute("aria-valuenow", /.+/);
      status = { ...status, install: { part: "ears", state: "downloading", received: 55, total: 100 } };
      await expect(progress).toHaveAttribute("aria-valuenow", "55");
      status = {
        ...status,
        install: { part: "ears", state: "failed", received: 55, total: 100, error: "Raw installer detail" },
      };
      await expect(card.getByRole("status")).toHaveText(scenario.failure);
      await expect(card).not.toContainText("Raw installer detail");
      await card.getByRole("button", { name: scenario.retry }).click();
      await expect(progress).toBeVisible();
      expect(attempts).toBe(2);
      const { install: _install, ...installed } = status;
      status = { ...installed, hears_installed: true };
      await expect(card.getByRole("switch")).toBeChecked();
      await expect(card.getByRole("button", { name: scenario.install })).toHaveCount(0);
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}
