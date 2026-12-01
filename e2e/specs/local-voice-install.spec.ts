import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import type { VoiceStatus } from "../../packages/protocol/src/index.ts";
import { expect, test } from "./kit.ts";

const locales = [
  {
    language: "en",
    settings: "Voice and calls",
    call: "Call Roby",
    speak: "APX voice",
    hear: "APX transcription",
    whisperSize: "0.15 GB",
    basicVoice: "Basic voice for Spanish and English.",
    localSetup: "Local call setup",
    callModel: "Model for calls",
    firstCall: "The first call may take a little longer while APX gets ready.",
    callFailure: "Couldn’t get local calls ready.",
    install: "Install now",
    retry: "Retry",
    failure: "Couldn't complete installation.",
    host: "On Northwind",
  },
  {
    language: "es",
    settings: "Voz y llamadas",
    call: "Llamar a Roby",
    speak: "Voz de APX",
    hear: "Transcripción de APX",
    whisperSize: "0,15 GB",
    basicVoice: "Voz básica para español e inglés.",
    localSetup: "Preparación de llamadas locales",
    callModel: "Modelo para llamadas",
    firstCall: "La primera llamada puede tardar un poco más mientras APX se prepara.",
    callFailure: "No se pudieron preparar las llamadas locales.",
    install: "Instalar ahora",
    retry: "Reintentar",
    failure: "No se pudo completar la instalación.",
    host: "En Northwind",
  },
];

for (const scenario of locales.flatMap((locale) => [1280, 390].map((width) => ({ ...locale, width })))) {
  test(`installs each voice capability independently at ${scenario.width}px in ${scenario.language}`, async ({
    page,
  }, testInfo) => {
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
        calls_installed: false,
        can_full: false,
        models: { speaks: "CPU voice", hears: "Whisper base", size_gb: 0.2, hears_gb: 0.15, folder: "~/.cache" },
      };
      let requested: "mouth" | "ears" | "all" = "mouth";
      const attempts: string[] = [];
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
        expect(route.request().postDataJSON()).toEqual({ part: requested });
        attempts.push(requested);
        status = { ...status, install: { part: requested, state: "downloading", received: 0, total: 0 } };
        return route.fulfill({ json: { ok: true } });
      });
      await page.setViewportSize({ width: scenario.width, height: 900 });
      await page.goto(env.core.url);
      await expect(page.getByRole("button", { name: scenario.call, exact: true }).first()).toBeVisible();
      await page.keyboard.press("ControlOrMeta+,");
      await page.getByRole("button", { name: scenario.settings, exact: true }).click();
      const speak = page.getByRole("listitem").filter({ hasText: scenario.speak });
      const hear = page.getByRole("listitem").filter({ hasText: scenario.hear });
      await expect(speak).toContainText(scenario.host);
      await expect(hear).toContainText(scenario.host);
      await expect(hear).toContainText(scenario.whisperSize);
      await expect(speak).toContainText(scenario.basicVoice);
      await expect(speak).not.toContainText(/GB/);
      const capture = async (card: typeof speak, name: string) => {
        if (!process.env.E2E_SCREENSHOTS) return;
        await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
        const path = testInfo.outputPath(`${scenario.language}-${scenario.width}-${name}.png`);
        await page.screenshot({ path, animations: "disabled" });
        await testInfo.attach(name, { path, contentType: "image/png" });
      };
      const setup = page.getByText(scenario.localSetup, { exact: true }).locator("../..");
      await expect(setup).toHaveCount(0);
      await capture(speak, "speak-empty");
      await capture(hear, "hear-empty");
      for (const part of ["mouth", "ears"] as const) {
        requested = part;
        const [card, other] = part === "mouth" ? [speak, hear] : [hear, speak];
        await card.getByRole("button", { name: scenario.install }).click();
        const progress = card.getByRole("progressbar");
        await expect(progress).toBeVisible();
        await expect(progress).not.toHaveAttribute("aria-valuenow", /.+/);
        await expect(other.getByRole("progressbar")).toHaveCount(0);
        status = { ...status, install: { part, state: "downloading", received: 55, total: 100 } };
        await expect(progress).toHaveAttribute("aria-valuenow", "55");
        await capture(card, `${part}-progress`);
        status = {
          ...status,
          install: { part, state: "failed", received: 55, total: 100, error: "Raw installer detail" },
        };
        await expect(card.getByRole("status")).toHaveText(scenario.failure);
        await expect(other.getByRole("status")).toHaveCount(0);
        await expect(card).not.toContainText("Raw installer detail");
        await capture(card, `${part}-error`);
        await card.getByRole("button", { name: scenario.retry }).click();
        await expect(progress).toBeVisible();
        const { install: _install, ...installed } = status;
        status = { ...installed, installed: true, hears_installed: part === "ears" };
        await expect(card.getByRole("switch")).toBeChecked();
        await expect(card.getByRole("button", { name: scenario.install })).toHaveCount(0);
        await capture(card, `${part}-ready`);
      }
      expect(attempts).toEqual(["mouth", "mouth", "ears", "ears"]);
      requested = "all";
      status = { ...status, call_engine: "native" };
      await page.reload();
      await expect(page.getByRole("button", { name: scenario.call, exact: true }).first()).toBeVisible();
      await page.keyboard.press("ControlOrMeta+,");
      await page.getByRole("button", { name: scenario.settings, exact: true }).click();
      await expect(setup).toContainText(scenario.host);
      const install = setup.getByRole("button", { name: scenario.install, exact: true });
      await expect(install).toBeEnabled();
      await capture(setup, "calls-available-to-install");
      await install.click();
      const bar = setup.getByRole("progressbar");
      await expect(bar).toBeVisible();
      await expect(bar).not.toHaveAttribute("aria-valuenow", /.+/);
      await expect(install).toHaveCount(0);
      status = { ...status, install: { part: "all", state: "downloading", received: 70, total: 100 } };
      await expect(bar).toHaveAttribute("aria-valuenow", "70");
      await capture(setup, "calls-progress");
      status = { ...status, install: { part: "all", state: "failed", received: 70, total: 100 } };
      const error = page.getByRole("status").filter({ hasText: scenario.callFailure });
      await expect(error).toBeVisible();
      for (const card of [speak, hear]) {
        await expect(card.getByRole("progressbar")).toHaveCount(0);
        await expect(card.getByRole("status")).toHaveCount(0);
        await expect(card.getByRole("switch")).toBeChecked();
      }
      await capture(error, "calls-error");
      await page.getByRole("button", { name: scenario.retry, exact: true }).click();
      await expect(bar).toBeVisible();
      const { install: _install, ...ready } = status;
      status = { ...ready, calls_installed: true };
      await expect(setup).toHaveCount(0);
      const model = page.getByText(scenario.callModel, { exact: true });
      await capture(model, "calls-ready");
      const { calls_installed: _callsInstalled, ...legacy } = status;
      status = legacy;
      await page.reload();
      await expect(page.getByRole("button", { name: scenario.call, exact: true }).first()).toBeVisible();
      await page.keyboard.press("ControlOrMeta+,");
      await page.getByRole("button", { name: scenario.settings, exact: true }).click();
      await expect(page.getByText(scenario.firstCall, { exact: true })).toBeVisible();
      await expect(setup).toHaveCount(0);
      expect(attempts).toEqual(["mouth", "mouth", "ears", "ears", "all", "all"]);
    } finally {
      try {
        if (!page.isClosed()) await page.goto("about:blank");
      } finally {
        await env.core.close();
        await env.cleanup();
      }
    }
  });
}
