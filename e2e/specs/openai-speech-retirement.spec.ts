import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const language of ["en", "es"] as const) {
  for (const width of [1280, 390]) {
    test(`OpenAI speech retirement preserves saved choices (${language}, ${width})`, async ({ page }, info) => {
      let now = Date.parse("2027-01-05T23:59:59Z");
      const env = await startCore({ llm: scriptedLlm(() => say("Hello")), clock: () => new Date(now) });
      const en = language === "en";
      const settings = en ? "Voice and calls" : "Voz y llamadas";
      const retired = en
        ? "OpenAI speech ends on January 6, 2027."
        : "La voz de OpenAI deja de funcionar el 6 de enero de 2027.";
      const unavailable = en
        ? "This OpenAI speech service is no longer supported."
        : "Este servicio de voz de OpenAI ya no es compatible.";
      const openSettings = async () => {
        await page.getByRole("button", { name: en ? /^Account/ : /^Cuenta/ }).waitFor();
        await page.keyboard.press("ControlOrMeta+,");
        await page.getByRole("button", { name: settings, exact: true }).click();
      };
      try {
        await env.client.call("setup.finish", {});
        await env.client.call("voice.set", {
          enabled: false,
          calls: true,
          call_engine: "services",
          call_speech: "legacy-speech",
        });
        const service = {
          kind: "speech" as const,
          dialect: "openai-speech" as const,
          label: "Legacy speech",
          base_url: "https://api.openai.com/v1",
          model: "tts-1-hd",
          voice: "alloy",
          enabled: true,
          needs_key: true,
        };
        await env.client.call("services.set", { id: "legacy-speech", service });
        await page.addInitScript((language) => {
          if (/^https?:$/.test(location.protocol)) localStorage.setItem("apx.prefs", JSON.stringify({ language }));
        }, language);
        await page.setViewportSize({ width, height: 900 });
        await page.goto(env.core.url);
        await openSettings();
        const row = page.locator(".res__row").filter({ hasText: "Legacy speech" });
        const notice = row.locator(".svc__notice");
        const readableNotice = async () => {
          expect((await notice.boundingBox())?.width).toBeGreaterThan(200);
          expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        };
        await expect(notice).toContainText(retired);
        await readableNotice();
        await row.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath("retiring.png") });
        await row.getByRole("button", { name: en ? "Edit" : "Editar", exact: true }).click();
        const dialog = page.getByRole("dialog").last();
        const model = dialog.getByRole("textbox", { name: en ? "Model" : "Modelo", exact: true });
        await expect(model).toHaveValue("tts-1-hd");
        await expect(dialog.getByRole("status").first()).toContainText(retired);
        await page.screenshot({ path: info.outputPath("saved-legacy.png") });
        await dialog.getByRole("button", { name: en ? "Save" : "Guardar", exact: true }).click();
        const saved = env.core.store.settings.read("services");
        now = Date.parse("2027-01-06T00:00:00Z");
        await page.reload();
        await openSettings();
        await expect(notice).toContainText(unavailable);
        await expect(row.getByText(en ? "Unavailable" : "No disponible", { exact: true })).toBeVisible();
        await expect(
          row.getByRole("button", { name: en ? "Test connection" : "Probar conexión", exact: true }),
        ).toBeDisabled();
        await expect(row.getByRole("status")).toHaveCount(1);
        await readableNotice();
        await row.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath("unavailable.png") });
        expect(env.core.store.settings.read("services")).toEqual(saved);
        expect((await env.client.call("voice.status", {})).call_speech).toBe("legacy-speech");
        expect((await env.client.call("calls.status", {})).missing).toBe("speech");
        const checked = await env.client.call("services.test", { id: "legacy-speech", service });
        expect(checked.speech_support).toBe("unavailable");
        expect(checked.ok).toBe(false);
        await page
          .locator(".config__content")
          .getByRole("button", { name: en ? "Add" : "Agregar", exact: true })
          .first()
          .click();
        await expect(dialog.getByRole("button", { name: "OpenAI", exact: true })).toHaveCount(0);
        await expect(dialog.getByText("gpt-realtime-2.1-mini", { exact: true })).toHaveCount(0);
        await page.screenshot({ path: info.outputPath("new-service.png") });
        await dialog.getByRole("button", { name: en ? "Cancel" : "Cancelar", exact: true }).click();
        await row.getByRole("button", { name: en ? "Edit" : "Editar", exact: true }).click();
        await expect(model).toHaveValue("tts-1-hd");
        await expect(dialog.getByRole("status").first()).toContainText(unavailable);
        await page.screenshot({ path: info.outputPath("saved-unavailable.png") });
        await dialog.getByRole("button", { name: en ? "Save" : "Guardar", exact: true }).click();
        expect(env.core.store.settings.read("services")).toEqual(saved);
        expect((await env.client.call("voice.status", {})).call_speech).toBe("legacy-speech");
        const calls = page.getByRole("combobox", { name: en ? "Speaks with" : "Habla con", exact: true });
        await calls.scrollIntoViewIfNeeded();
        await expect(calls).toContainText(en ? "Service no longer available" : "El servicio ya no está disponible");
        await page.screenshot({ path: info.outputPath("call-choice-preserved.png") });
        test.info().annotations.push({
          type: "runtime",
          description: `Isolated core ${(await env.client.call("system.health", {})).code_sha}; no synthesis or paid inference`,
        });
      } finally {
        await page.goto("about:blank");
        await env.core.close();
        await env.cleanup();
      }
    });
  }
}
