// The corner cards: a newer release, the Discord and a star on GitHub, one at a time, each said once per device (the
// update card again each time APX opens, until it is updated). The core's update answer is stood in for (the sandbox never asks the release feed).
import type { Route } from "@playwright/test";
import { expect, open, openSettings, test } from "./kit.ts";

// The deck of cards at the foot of the compact sidebar.
test.use({ cornerCards: true, compactSidebar: true });

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("one card at a time: closing one brings the next, and closed stays closed", async ({ page }) => {
  await open(page);
  const corner = page.getByRole("complementary", { name: "Novedades e invitaciones" });
  await expect(corner.getByText("Sumate a la comunidad")).toBeVisible();
  // The star card waits behind the deck's front one: nothing of it to reach yet.
  await expect(corner.getByRole("button", { name: "Dar una estrella" })).toHaveCount(0);

  await corner.locator('[data-card="discord"]').getByRole("button", { name: "Cerrar" }).click();
  await expect(corner.getByText("Sumate a la comunidad")).toBeHidden();
  await expect(corner.getByText("¿Te gusta APX?")).toBeVisible();

  await page.reload();
  await expect(corner.getByText("¿Te gusta APX?")).toBeVisible();
  await expect(corner.getByText("Sumate a la comunidad")).toBeHidden();

  // Acting on it is enough: the repo opens in a new tab and the card does not come back.
  const popup = page.waitForEvent("popup");
  await page.context().route("https://github.com/**", (route) => route.fulfill({ body: "ok" }));
  await corner.getByRole("button", { name: "Dar una estrella" }).click();
  expect((await popup).url()).toContain("github.com/agentprojectcontext/apx");
  await expect(corner).toBeHidden();
});

test("a newer release shows in the strip, opens the update dialog, and once closed comes back when APX opens again", async ({
  page,
}) => {
  let latest = "9.1.0";
  await page.route("**/rpc/system.updates", async (route: Route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown> };
    await route.fulfill({
      response: res,
      json: { ...body, result: { ...body.result, source: "release", behind: 1, latest, changes: ["feat: a"] } },
    });
  });
  await open(page);
  // APX's own update is in the strip over the page, whatever the sidebar; the cards keep the rest.
  const card = page.locator('.noticestrip[data-card="update"]');
  await expect(page.locator('.corner [data-card="update"]')).toHaveCount(0);
  await expect(card.getByText("Salió APX 9.1.0")).toBeVisible();
  await card.getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await expect(dialog.getByText("feat: a")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Closed, it leaves for now.
  await card.getByRole("button", { name: "Descartar" }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText("Sumate a la comunidad")).toBeVisible();
  // An update left for later is said again the next time APX opens.
  await page.reload();
  await expect(card.getByText("Salió APX 9.1.0")).toBeVisible();

  latest = "9.2.0";
  await page.reload();
  await expect(card.getByText("Salió APX 9.2.0")).toBeVisible();
});

test("telemetry report translations wait for settings while consent stays available on the first screen", async ({
  page,
}) => {
  const reports: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("telemetry-settings-")) reports.push(request.url());
  });
  await open(page);
  expect(reports).toEqual([]);
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: "Configuración", exact: true });
  await settings.getByRole("button", { name: "Avanzado", exact: true }).click();
  await expect(settings.getByText("Estadísticas de uso", { exact: true })).toBeVisible();
  await expect(
    settings.getByText("La telemetría está apagada en esta computadora: no se envía nada.", { exact: false }),
  ).toBeVisible();
  await expect(settings.getByText("Próximo reporte", { exact: true })).toBeVisible();
  await expect(settings.getByText("Tokens de entrada", { exact: true })).toBeVisible();
  expect(reports.length).toBeGreaterThan(0);
  await settings.getByRole("button", { name: "Cerrar", exact: true }).click();
});

test("an install from before telemetry is asked once in the corner, and closing the card is a no", async ({ page }) => {
  const asked: boolean[] = [];
  let usage: boolean | null = null;
  const state = () => ({
    enabled: true,
    install_id: "6f1c2b9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f",
    usage,
    sent: {},
    last: null,
    preview: { tokens_in: 0, tokens_out: 0, runs: 0, projects: 1, agents: 1, channels: 0, routines: 0 },
  });
  // The sandbox core sends nothing (APX_TELEMETRY=off): the panel is shown one that would.
  await page.route("**/rpc/telemetry.get", (route: Route) => route.fulfill({ json: { ok: true, result: state() } }));
  await page.route("**/rpc/telemetry.set", async (route: Route) => {
    usage = (route.request().postDataJSON() as { usage: boolean }).usage;
    asked.push(usage);
    await route.fulfill({ json: { ok: true, result: state() } });
  });
  await open(page);
  const card = page.locator('[data-card="telemetry"]');
  await expect(card.getByText("Ayudá a mejorar APX")).toBeVisible();
  // It says where to read what is sent before anyone answers.
  await expect(card.getByRole("link", { name: "Qué se envía" })).toHaveAttribute("href", /reference\/privacy/);
  await card.getByRole("button", { name: "Cerrar" }).click();
  await expect(card).toBeHidden();
  expect(asked).toEqual([false]);
  await page.reload();
  await expect(page.getByText("Sumate a la comunidad")).toBeVisible();
  await expect(card).toBeHidden();
});
