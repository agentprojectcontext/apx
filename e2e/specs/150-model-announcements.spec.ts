import type { ModelAnnouncement } from "../../packages/protocol/src/domain.ts";
import { expect, open, rpc, test, world } from "./kit.ts";

test.use({ cornerCards: true, compactSidebar: true });

test("a session-only launch opens external sessions without API access claims", async ({ page }) => {
  await rpc("setup.finish");
  await addLaunchProvider("launch-session-ui");
  try {
    await page.route("**/rpc/models.list", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.result.announcements = body.result.announcements.map((launch: ModelAnnouncement) => ({
        ...launch,
        destination: "sessions",
        engines: ["claude"],
        access: {
          en: "Check the models included in your external session's plan.",
          es: "Revisá los modelos incluidos en el plan de tu sesión externa.",
        },
      }));
      await route.fulfill({ response, json: body });
    });
    await open(page);
    const card = page.locator('[data-card="model:gemini-4-hydrogen-2026-11-12"]');
    await expect(card).not.toContainText("API");
    await card.getByRole("button", { name: "Revisar sesiones" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Sesiones externas" })).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await rpc("providers.set", { id: "launch-session-ui", provider: null });
  }
});

async function addLaunchProvider(id: string) {
  const { llm } = await world.info();
  await rpc("providers.set", {
    id,
    provider: {
      label: "Launch models",
      preset: "openai-compatible",
      transport: "openai-chat",
      base_url: llm,
      needs_key: false,
      enabled: true,
      models: ["gemini-4-argon", "gemini-4-hydrogen", "claude-fable-5-2"],
    },
  });
}

for (const language of ["es", "en"] as const) {
  test(`verified launch keeps its tested status: ${language}`, async ({ page }) => {
    await rpc("setup.finish");
    await addLaunchProvider("launch-verified-ui");
    try {
      await page.route("**/rpc/models.list", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.result.announcements = body.result.announcements.map((launch: ModelAnnouncement) => ({
          ...launch,
          integration: "verified",
        }));
        await route.fulfill({ response, json: body });
      });
      await page.addInitScript((lang) => {
        const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
        localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, language: lang }));
      }, language);
      await open(page);
      const card = page.locator('[data-card="model:gemini-4-hydrogen-2026-11-12"]');
      await expect(card).toContainText(
        language === "es" ? "12 nov 2026 · Probado en APX." : "Nov 12, 2026 · Tested in APX.",
      );
    } finally {
      await page.unrouteAll({ behavior: "wait" });
      await rpc("providers.set", { id: "launch-verified-ui", provider: null });
    }
  });
}

for (const compactSidebar of [true, false]) {
  test.describe(compactSidebar ? "Compact sidebar" : "Full sidebar", () => {
    test.use({ compactSidebar });
    for (const language of ["es", "en"] as const) {
      test(`official launch cards: ${language}, review, dismiss, reload and no model changes`, async ({ page }) => {
        await rpc("setup.finish");
        const before = await rpc("models.config");
        const calls = await world.llmCalls();
        await addLaunchProvider("launch-primary");
        await addLaunchProvider("launch-secondary");
        try {
          const { announcements, engines } = await rpc<{
            announcements: ModelAnnouncement[];
            engines: { id: string; models: { id: string; chat: boolean }[] }[];
          }>("models.list", { refresh: true });
          for (const id of ["launch-primary", "launch-secondary"])
            expect(engines.find((engine) => engine.id === id)?.models).toContainEqual(
              expect.objectContaining({ id: "gemini-4-argon", chat: true }),
            );
          expect(announcements.some((launch) => launch.model === "gemini-4-argon")).toBe(false);
          const hydrogen = announcements.find((a) => a.model === "gemini-4-hydrogen");
          expect(hydrogen?.integration).toBe("pending");
          expect(hydrogen?.engines).toEqual(["launch-primary", "launch-secondary"]);
          await page.addInitScript((lang) => {
            const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
            localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, language: lang }));
          }, language);
          await open(page);
          await expect(page.locator('[data-card="model:gemini-4-argon-2026-10-13"]')).toHaveCount(0);
          const card = page.locator('[data-card="model:gemini-4-hydrogen-2026-11-12"]');
          await expect(card.getByText("Gemini 4 Hydrogen", { exact: true })).toBeVisible();
          await expect(card).not.toContainText(/Todavía no se probó en APX|Not yet tested in APX/);
          await expect(card).not.toContainText(/Probado en APX|Tested in APX/);
          await expect(card).toContainText(language === "es" ? "12 nov 2026" : "Nov 12, 2026");
          await expect(card.getByRole("link")).toHaveAttribute(
            "href",
            /blog.google\/.*introducing-gemini-4-hydrogen\//,
          );
          await expect(card.getByRole("link")).toBeVisible();
          await expect(page.locator('.noticestrip[data-card^="model:"]')).toHaveCount(0);
          await expect(page.getByRole("dialog")).toHaveCount(0);
          await page.screenshot({ path: test.info().outputPath(`launch-${language}-desktop.png`) });
          await card.getByRole("button", { name: language === "es" ? "Revisar modelos" : "Review models" }).click();
          await expect(page.getByRole("dialog")).toBeVisible();
          await expect(page.getByRole("dialog")).toContainText("Launch models");
          await page.keyboard.press("Escape");
          await expect(card).toBeVisible();
          const dismiss = language === "es" ? "Cerrar" : "Close";
          await card.getByRole("button", { name: dismiss, exact: true }).click();
          await expect(page.locator('[data-card="model:claude-fable-5-2-2026-11-09"]')).toBeVisible();
          await page.reload();
          await expect(card).toHaveCount(0);
          await expect(page.locator('[data-card="model:claude-fable-5-2-2026-11-09"]')).toContainText("30");
          await page.setViewportSize({ width: 390, height: 844 });
          const phoneCard = page.locator('[data-card="model:claude-fable-5-2-2026-11-09"]');
          await expect(phoneCard).toBeVisible();
          await expect(phoneCard).not.toContainText(/Todavía no se probó en APX|Not yet tested in APX/);
          await expect(phoneCard).not.toContainText(/Probado en APX|Tested in APX/);
          await expect(phoneCard.getByRole("link")).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          await page.screenshot({ path: test.info().outputPath(`launch-${language}-phone.png`) });
          expect(await rpc("models.config")).toEqual(before);
          expect(await world.llmCalls()).toBe(calls);
        } finally {
          await rpc("providers.set", { id: "launch-primary", provider: null });
          await rpc("providers.set", { id: "launch-secondary", provider: null });
        }
      });
    }
  });
}
