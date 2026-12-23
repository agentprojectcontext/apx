import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

test("a chat with an agent that is a hat now stays to read and goes on in a new one", async ({ page }, info) => {
  const h = await hatsProject({ port: 0 });
  try {
    const old = await h.chat(h.project, h.writer);
    await h.send(old, "Is the pricing page ready to publish?");
    await h.apply();
    await h.call("setup.finish", {});
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${h.env.core.url}/#thread=${old}`);
    await expect(page.getByText("Is the pricing page ready to publish?").first()).toBeVisible();
    await expect(page.getByText(/^Era un chat con Writer, que ahora es .*Quedó para leer\.$/)).toBeVisible();
    await expect(page.locator(".composer__plus")).toHaveCount(0);
    await shot("old-1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "Seguir con Rosa en un chat nuevo" })).toBeVisible();
    await shot("old-390");
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.getByRole("button", { name: "Seguir con Rosa en un chat nuevo" }).click();
    await expect(page.getByRole("textbox", { name: "Escribile a Rosa" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Sombrero de este chat/ })).toBeVisible();
    const back = page.getByRole("button", { name: "Viene de tu chat con Writer" });
    await expect(back).toBeVisible();
    await shot("new-1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(back).toBeVisible();
    await shot("new-390");
    await page.setViewportSize({ width: 1280, height: 800 });
    await back.click();
    await page.getByRole("button", { name: "Sigue en un chat nuevo" }).click();
    await expect(page.getByRole("textbox", { name: "Escribile a Rosa" })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
