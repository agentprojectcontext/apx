// The welcome slides: each said once per device, newest first, each a clip from the docs site; where one cannot
// load, each slide's still stays in its place. Outside hosts are stood in for: the sandbox never reaches them.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { enWelcome } from "../../apps/web/src/i18n/welcome-en.ts";
import { esWelcome } from "../../apps/web/src/i18n/welcome-es.ts";
import { ALL_SLIDES, slidesToShow } from "../../apps/web/src/shell/welcomeFilm.ts";
import { buildVersion } from "../../scripts/version.ts";
import { expect, open, test } from "./kit.ts";

const webDir = new URL("../../apps/web/", import.meta.url);
const desktop = JSON.parse(readFileSync(new URL("../../apps/desktop/package.json", import.meta.url), "utf8")) as {
  version: string;
};
const version = process.env.APX_VERSION || buildVersion(desktop.version, fileURLToPath(webDir));
const slides = slidesToShow(version, []);

test.use({ welcome: true });

const noClips = (page: Page) => page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
const keep = (page: Page, corner: object) =>
  page.addInitScript((corner) => {
    try {
      if (sessionStorage.getItem("welcome-fixture")) return;
      sessionStorage.setItem("welcome-fixture", "1");
      localStorage.setItem("apx.corner", JSON.stringify({ discord: true, star: true, ...corner }));
    } catch {}
  }, corner);

test("the owner steps through the slides and Skip closes them for good", async ({ page }) => {
  await noClips(page);
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  await expect(dialog.getByText(`1 de ${slides.length}`, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Atrás" })).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Sombreros para tus agentes" })).toBeVisible();
  // The clip cannot load: its still is there, with the slide's name.
  await expect(dialog.getByRole("img", { name: "Sombreros para tus agentes" })).toBeVisible();
  await dialog.getByRole("button", { name: "Siguiente" }).click();
  await expect(dialog.getByRole("heading", { name: "Tareas que avanzan solas" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("heading", { name: "Más canales, a tu manera" })).toBeVisible();
  await expect(dialog.getByText(`3 de ${slides.length}`, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Atrás" }).click();
  await expect(dialog.getByRole("heading", { name: "Tareas que avanzan solas" })).toBeVisible();

  await dialog.getByRole("button", { name: "Saltear" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("the last slide ends with Vamos", async ({ page }) => {
  await noClips(page);
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  for (let i = 1; i < slides.length; i++) await dialog.getByRole("button", { name: "Siguiente" }).click();
  const last = slides.at(-1);
  if (!last) throw new Error(`No welcome slides for ${version}`);
  await expect(dialog.getByRole("heading", { name: esWelcome[`welcome.${last.key}.title`] })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Siguiente" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Vamos" }).click();
  await expect(dialog).toBeHidden();
});

const shown = new Map<string, string[]>();
for (const lang of ["es", "en"] as const) {
  test(`every slide's clip plays on wide and narrow screens (${lang})`, async ({ page }, info) => {
    const es = lang === "es";
    const words = es ? esWelcome : enWelcome;
    await page.addInitScript((lang) => localStorage.setItem("apx.prefs", JSON.stringify({ language: lang })), lang);
    await page.route("https://apxagent.app/media/whats-new/**", async (route) => {
      const file = new URL(route.request().url()).pathname.split("/").slice(-2).join("/");
      await route.fulfill({
        contentType: "video/mp4",
        body: readFileSync(new URL(`../../apps/docs/public/media/whats-new/${file}`, import.meta.url)),
      });
    });
    await open(page);
    const dialog = page.getByRole("dialog", { name: words["welcome.title"] });
    const stills: string[] = [];
    for (const [index, { key }] of slides.entries()) {
      await expect(dialog.getByRole("heading", { name: words[`welcome.${key}.title`] })).toBeVisible();
      const video = dialog.locator("video");
      await expect(video).toHaveAttribute("src", new RegExp(`/${lang}/${key}\\.mp4$`));
      stills.push((await video.getAttribute("poster")) ?? "");
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
      await page.screenshot({ path: info.outputPath(`${key}-desktop.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      const forward = dialog.getByRole("button", {
        name: words[index === slides.length - 1 ? "welcome.cta" : "welcome.next"],
        exact: true,
      });
      await expect(forward).toBeInViewport({ ratio: 1 });
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
      await page.screenshot({ path: info.outputPath(`${key}-phone.png`) });
      await page.setViewportSize({ width: 1280, height: 900 });
      await forward.click();
    }
    await expect(dialog).toBeHidden();
    shown.set(lang, stills);
    // The still a person sees while the clip loads is in their language too.
    for (const still of shown.get("es") ?? []) if (lang === "en") expect(stills).not.toContain(still);
  });
}

test("after an update only the slide not seen yet shows, and once", async ({ page }) => {
  await noClips(page);
  const unseen = slides.at(-1);
  if (!unseen) throw new Error(`No welcome slides for ${version}`);
  await keep(page, { welcomeSeen: ALL_SLIDES.filter((k) => k !== unseen.key) });
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  await expect(dialog.getByRole("heading", { name: esWelcome[`welcome.${unseen.key}.title`] })).toBeVisible();
  await expect(dialog.getByText("1 de 1")).toBeVisible();
  await dialog.getByRole("button", { name: "Vamos" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("a device that saw the slides of earlier releases gets all the new ones", async ({ page }) => {
  await noClips(page);
  await keep(page, { welcome: "whats-new-2.14.3", welcomeSeen: ["gemini-helium", "gpt-6-3-astra", "channels"] });
  await open(page);
  await expect(
    page.getByRole("dialog", { name: "Lo nuevo de APX" }).getByText(`1 de ${slides.length}`, { exact: true }),
  ).toBeVisible();
});
