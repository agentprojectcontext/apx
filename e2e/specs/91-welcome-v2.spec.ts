// The welcome slides: each said once per device, newest first, each a clip from the docs site; where one cannot
// load, each slide's still stays in its place. Outside hosts are stood in for: the sandbox never reaches them.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { esWelcome } from "../../apps/web/src/i18n/welcome-es.ts";
import { ALL_SLIDES, seenBefore, slidesToShow } from "../../apps/web/src/shell/welcomeFilm.ts";
import { buildVersion } from "../../scripts/version.ts";
import { expect, open, test } from "./kit.ts";

const webDir = new URL("../../apps/web/", import.meta.url);
const desktop = JSON.parse(readFileSync(new URL("../../apps/desktop/package.json", import.meta.url), "utf8")) as {
  version: string;
};
const version = process.env.APX_VERSION || buildVersion(desktop.version, fileURLToPath(webDir));
const slides = slidesToShow(version, []);

// A slide is news for two minor releases, so a build past 2.19 no longer shows the 2.18.1 slides the stepping and clip
// specs go through. Those two run the welcome as a 2.19.1 build shows it: the panel's baked-in version is swapped on
// its way to the browser, and the spec fails if it finds none to swap.
const AS_RELEASE = "2.19.1";
const shownAsRelease = slidesToShow(AS_RELEASE, []);
const asRelease = async (page: import("@playwright/test").Page) => {
  let swapped = 0;
  const baked = new RegExp(`(["'\`])${version.replace(/[.+]/g, "\\$&")}\\1`, "g");
  await page.route("**/assets/WelcomeV2-*.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(baked, (_, quote: string) => {
      swapped++;
      return `${quote}${AS_RELEASE}${quote}`;
    });
    await route.fulfill({ response, body });
  });
  return () => swapped;
};

test.use({ welcome: true });

test("the owner steps through the slides and Skip closes them for good", async ({ page }) => {
  await page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
  const swapped = await asRelease(page);
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  await expect(dialog).toBeVisible();
  expect(swapped()).toBeGreaterThan(0);
  await expect(dialog.getByText(`1 de ${shownAsRelease.length}`, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Atrás" })).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Gemini Helium" })).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Hablá con APX desde tu teléfono" })).toBeVisible();
  await expect(dialog.getByRole("img", { name: "Hablá con APX desde tu teléfono" })).toBeVisible();
  await dialog.getByRole("button", { name: "Siguiente" }).click();
  await expect(dialog.getByRole("heading", { name: "Tus recados, de camino" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("heading", { name: "Decí su nombre y pedile" })).toBeVisible();
  await expect(dialog.getByText(`3 de ${shownAsRelease.length}`, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Atrás" }).click();
  await expect(dialog.getByRole("heading", { name: "Tus recados, de camino" })).toBeVisible();

  await dialog.getByRole("button", { name: "Saltear" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("upgrading from 2.19.1 opens Astra first and its action opens agent models without changing selections", async ({
  page,
}, info) => {
  await keep(page, { welcomeSeen: ALL_SLIDES.filter((key) => key !== "gpt-6-3-astra") });
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  await expect(dialog.getByRole("heading", { name: "GPT‑6.3 Astra" })).toBeVisible();
  await expect(dialog.getByText("1 de 1", { exact: true })).toBeVisible();
  await expect(dialog.locator("video")).toHaveCount(0);
  await expect(dialog.getByText(/OpenRouter|OpenCode Zen/)).toHaveCount(0);
  await expect(dialog.getByText(/Podés elegirlo cuando tu conexión lo ofrezca/)).toBeVisible();
  await expect(dialog.getByText("GPT‑6.3 Astra", { exact: true })).toHaveCount(1);
  await expect(dialog.locator(".welcome__video").getByRole("button")).toHaveCount(0);
  const action = dialog.getByRole("button", { name: "Ir a modelos de agentes" });
  const assertActionOrder = async () => {
    const text = await dialog.locator(".welcome__slidetext").boundingBox();
    const button = await action.boundingBox();
    const art = await dialog.locator(".welcome__video").boundingBox();
    if (!text || !button || !art) throw new Error("The slide must be visible");
    expect(button.y).toBeGreaterThanOrEqual(text.y + text.height);
    expect(button.y + button.height).toBeLessThanOrEqual(art.y);
  };
  await assertActionOrder();
  await page.screenshot({ path: info.outputPath("astra-desktop-es.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByRole("button", { name: "Ir a modelos de agentes" })).toBeInViewport();
  await assertActionOrder();
  await page.screenshot({ path: info.outputPath("astra-phone-es.png") });
  const before = await page.request.post("/rpc/models.config", { data: {} });
  const config = await before.json();
  expect(config.ok).toBe(true);
  await dialog.getByRole("button", { name: "Ir a modelos de agentes" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Agentes", exact: true })).toBeVisible();
  const after = await page.request.post("/rpc/models.config", { data: {} });
  expect(await after.json()).toEqual(config);
  await page.reload();
  await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("the Astra update is readable in English on desktop and phone", async ({ page }, info) => {
  await keep(page, { welcomeSeen: ALL_SLIDES.filter((key) => key !== "gpt-6-3-astra") });
  await page.addInitScript(() => localStorage.setItem("apx.prefs", JSON.stringify({ language: "en" })));
  await open(page);
  const dialog = page.getByRole("dialog", { name: "What's new in APX" });
  await expect(dialog.getByRole("heading", { name: "GPT‑6.3 Astra" })).toBeVisible();
  await expect(dialog.getByText("1 of 1", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Go to agent models" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("astra-desktop-en.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByRole("button", { name: "Go to agent models" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("astra-phone-en.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

for (const language of ["es", "en"] as const) {
  test(`Helium is the only new slide on update and works at both widths (${language})`, async ({ page }, info) => {
    const es = language === "es";
    await keep(page, { welcomeSeen: ALL_SLIDES.filter((key) => key !== "gemini-helium") });
    await page.addInitScript((lang) => localStorage.setItem("apx.prefs", JSON.stringify({ language: lang })), language);
    await page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page);
    const dialog = page.getByRole("dialog", { name: es ? "Lo nuevo de APX" : "What's new in APX" });
    await expect(dialog.getByRole("heading", { name: "Gemini Helium" })).toBeVisible();
    await expect(dialog.getByText(es ? "1 de 1" : "1 of 1", { exact: true })).toBeVisible();
    const capacity = dialog.getByText(es ? "Hasta 1 millón de tokens de contexto" : "Up to 1 million context tokens");
    const action = dialog.getByRole("button", { name: es ? "Ir a Agentes" : "Go to Agents" });
    await expect(capacity).toBeVisible();
    await expect(dialog.locator("video, canvas")).toHaveCount(0);
    const art = dialog.locator(".welcome-helium__art");
    await expect(art).toHaveAttribute("aria-hidden", "true");
    const motion = () => art.evaluate((svg) => svg.getAnimations({ subtree: true }).map((a) => a.playState));
    await expect.poll(motion).toEqual(["finished", "finished", "finished", "finished"]);
    await page.screenshot({ path: info.outputPath(`helium-desktop-${language}.png`) });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(capacity).toBeInViewport({ ratio: 1 });
    await expect(action).toBeInViewport({ ratio: 1 });
    expect(await motion()).toEqual([]);
    await page.screenshot({ path: info.outputPath(`helium-phone-${language}.png`) });

    const modelConfig = async () => (await page.request.post("/rpc/models.config", { data: {} })).json();
    const before = await modelConfig();
    expect(before.ok).toBe(true);
    await action.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: es ? "Agentes" : "Agents", exact: true })).toBeVisible();
    expect(await modelConfig()).toEqual(before);
    await page.reload();
    await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
    await expect(dialog).toBeHidden();
  });
}

test("the last slide ends with Vamos", async ({ page }) => {
  await page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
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

test("the three phone clips play on wide and narrow screens", async ({ page }, info) => {
  const keys = ["phone-calls", "errands-on-the-way", "wake-by-voice"];
  await keep(page, { welcomeSeen: ALL_SLIDES.filter((key) => !keys.includes(key)) });
  const swapped = await asRelease(page);
  await page.route("https://apxagent.app/media/whats-new/**", async (route) => {
    const file = new URL(route.request().url()).pathname.split("/").at(-1);
    if (!file || !keys.some((key) => file === `${key}.mp4`)) return route.abort();
    await route.fulfill({
      contentType: "video/mp4",
      body: readFileSync(new URL(`../../apps/docs/public/media/whats-new/es/${file}`, import.meta.url)),
    });
  });
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  await expect(dialog).toBeVisible();
  expect(swapped()).toBeGreaterThan(0);
  for (const [index, key] of keys.entries()) {
    await expect(
      dialog.getByRole("heading", { name: esWelcome[`welcome.${key}.title` as keyof typeof esWelcome] }),
    ).toBeVisible();
    const video = dialog.locator("video");
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
    await page.screenshot({ path: info.outputPath(`${key}-desktop.png`) });
    await page.setViewportSize({ width: 390, height: 844 });
    const forward = dialog.getByRole("button", {
      name: index === keys.length - 1 ? "Vamos" : "Siguiente",
      exact: true,
    });
    await expect(forward).toBeVisible();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
    await page.screenshot({ path: info.outputPath(`${key}-phone.png`) });
    await page.setViewportSize({ width: 1280, height: 900 });
    await forward.click();
  }
  await expect(dialog).toBeHidden();
});

const keep = (page: import("@playwright/test").Page, corner: object) =>
  page.addInitScript((corner) => {
    try {
      if (sessionStorage.getItem("welcome-fixture")) return;
      sessionStorage.setItem("welcome-fixture", "1");
      localStorage.setItem("apx.corner", JSON.stringify({ discord: true, star: true, ...corner }));
    } catch {}
  }, corner);

test("after an update only the slide not seen yet shows, and once", async ({ page }) => {
  await page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
  // The oldest slide this version still shows: older ones expire as releases go by.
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

test("a device that closed the 2.14.3 welcome sees only what came after it", async ({ page }) => {
  await page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
  await keep(page, { welcome: "whats-new-2.14.3" });
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Lo nuevo de APX" });
  const unseen = slidesToShow(version, seenBefore("whats-new-2.14.3"));
  const first = unseen[0];
  if (!first) throw new Error(`No welcome slides for ${version}`);
  await expect(dialog.getByRole("heading", { name: esWelcome[`welcome.${first.key}.title`] })).toBeVisible();
  await expect(dialog.getByText(`1 de ${unseen.length}`, { exact: true })).toBeVisible();
});

// What a device kept after closing an earlier welcome: the v2 one, then the single-film one.
for (const kept of [true, "whats-new-2.14"]) {
  test(`someone who closed an earlier welcome (${kept}) sees the new slides once`, async ({ page }) => {
    await page.route("https://apxagent.app/**", (route) => route.abort("aborted"));
    await keep(page, { welcome: kept });
    await open(page);
    await expect(
      page.getByRole("dialog", { name: "Lo nuevo de APX" }).getByText(`1 de ${slides.length}`, { exact: true }),
    ).toBeVisible();
  });
}
