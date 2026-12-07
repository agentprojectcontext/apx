// A newer APX: its card shows only when there is one, lists what changed and updates on the owner's word; a newer
// panel on disk asks to reload; a server install offers the newer release, and the desktop app its own. The core's
// answers and the app's bridge are stood in for here (the sandbox touches neither git nor the release feed).
import type { Page, Route } from "@playwright/test";
import { expect, open, test } from "./kit.ts";

/** The update's card: in the sidebar's corner, or the strip over the page with the full sidebar. */
const card = (page: Page) => page.locator('[data-card="update"]');

const answer = (page: Page, method: string, edit: (result: Record<string, unknown>) => unknown) =>
  page.route(`**/rpc/${method}`, async (route: Route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown> };
    await route.fulfill({ response: res, json: { ...body, result: edit(body.result) } });
  });

// A stood-in answer still in flight when a test ends must not fail it: its page is closing.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("no card while APX is up to date, and never a pill in the top bar", async ({ page }) => {
  await open(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(card(page)).toBeHidden();
  await expect(page.locator('[data-card="panel"]')).toBeHidden();
  await expect(page.locator(".topbar .updatepill")).toHaveCount(0);
});

test("a newer APX: its changes, and Update now", async ({ page }) => {
  await answer(page, "system.updates", (r) => ({ ...r, source: "git", behind: 2, changes: ["feat: a", "fix: b"] }));
  await answer(page, "system.update", () => ({ ok: true, restart: false, log: "ok" }));
  await open(page);
  await expect(card(page).getByText("Hay cambios nuevos en APX")).toBeVisible();
  await expect(card(page).getByText(/^2 cambios que este APX/)).toBeVisible();
  await card(page).getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await expect(dialog.getByText("fix: b")).toBeVisible();
  await dialog.getByRole("button", { name: "Actualizar ahora" }).click();
  await expect(dialog.getByText("Listo. Reiniciá APX para usar la versión nueva.")).toBeVisible();
});

test("APX's own updates stay in the strip over the page, even with the compact sidebar", async ({ page }) => {
  await answer(page, "system.updates", (r) => ({ ...r, source: "git", behind: 3, changes: ["feat: a"] }));
  await answer(page, "system.health", (r) => ({ ...r, panel: "index-NEWER000.js" }));
  // A window this short always has the compact sidebar, whose other notices are cards at its foot.
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page);
  const strip = page.locator(".noticestrip");
  await expect(page.locator('.noticestrip[data-card="panel"]')).toBeVisible();
  await expect(page.locator('.corner [data-card="update"], .corner [data-card="panel"]')).toHaveCount(0);
  // The next update notice is a step away in the same strip.
  await strip.getByRole("button", { name: "Descartar" }).click();
  await expect(page.locator('.noticestrip[data-card="update"]')).toBeVisible();
});

test("a newer panel on disk asks to reload", async ({ page }) => {
  await answer(page, "system.health", (r) => ({ ...r, panel: "index-NEWER000.js" }));
  await open(page);
  const panel = page.locator('[data-card="panel"]');
  await expect(panel.getByText("Hay un panel nuevo")).toBeVisible();
  const reloaded = page.waitForEvent("load");
  await panel.getByRole("button", { name: "Recargar" }).click();
  await reloaded;
});

test("the quick window, with no top bar, loads a newer panel itself when shown again", async ({ page }) => {
  await page.goto("/?quick=1");
  await expect(page.locator("section.quick")).toBeVisible();
  await answer(page, "system.health", (r) => ({ ...r, panel: "index-NEWER000.js" }));
  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await reloaded;
});

test("a daemon installed from a bundle offers the newer release by its version", async ({ page }) => {
  await answer(page, "system.updates", (r) => ({
    ...r,
    source: "release",
    behind: 1,
    latest: "9.1.0",
    changes: ["feat: sidebar sections"],
  }));
  await answer(page, "system.update", () => ({ ok: true, restart: false, log: "installed" }));
  await open(page);
  await expect(card(page).getByText("Salió APX 9.1.0")).toBeVisible();
  await card(page).getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await expect(dialog.getByText("Salió APX 9.1.0. Qué trae:")).toBeVisible();
  await expect(dialog.getByText("feat: sidebar sections")).toBeVisible();
  await dialog.getByRole("button", { name: "Actualizar ahora" }).click();
  await expect(dialog.getByText("Listo. Reiniciá APX para usar la versión nueva.")).toBeVisible();
});

test("a browser on the desktop app's core says a newer APX is out, and to update it from the app", async ({ page }) => {
  await answer(page, "system.updates", (r) => ({
    ...r,
    source: "app",
    behind: 1,
    latest: "9.1.0",
    changes: ["feat: sidebar sections"],
  }));
  await open(page);
  await expect(card(page).getByText("Salió APX 9.1.0")).toBeVisible();
  await card(page).getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await expect(dialog.getByText(/Actualizalo desde la app de APX/)).toBeVisible();
  await expect(dialog.getByText("feat: sidebar sections")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Actualizar ahora" })).toBeHidden();
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(dialog).toBeHidden();
});

test("inside the desktop app, its core's notice gives way to the app's own", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).apxDesktop = {
      platform: "linux",
      coreLocal: true,
      setBrowserBounds: () => {},
      updateStatus: async () => ({ current: "9.1.0", notes: [], install: "none" }),
    };
  });
  await answer(page, "system.updates", (r) => ({ ...r, source: "app", behind: 1, latest: "9.1.0", changes: [] }));
  await open(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(card(page)).toBeHidden();
});

/** The desktop app's bridge, as its preload exposes it, with a newer app out. */
const desktopWithUpdate = (page: Page, install: "auto" | "drag") =>
  page.addInitScript((mode) => {
    const w = window as unknown as Record<string, unknown>;
    w.installs = Number(sessionStorage.getItem("installs") ?? 0);
    w.restarts = 0;
    // Kept across a reload, as the app keeps it while the panel reloads.
    const ready = () => sessionStorage.getItem("ready") ?? undefined;
    w.apxDesktop = {
      platform: mode === "drag" ? "darwin" : "linux",
      setBrowserBounds: () => {},
      updateStatus: async () => ({
        current: "9.0.0",
        latest: "9.1.0",
        notes: ["feat: app updates"],
        install: mode,
        ready: ready(),
      }),
      installUpdate: async () => {
        w.installs = Number(w.installs) + 1;
        sessionStorage.setItem("installs", String(w.installs));
        if (mode === "auto") sessionStorage.setItem("ready", "9.1.0");
        return { ok: true, ready: mode === "auto" };
      },
      restartToUpdate: () => {
        w.restarts = Number(w.restarts) + 1;
      },
    };
  }, install);

const count = (page: Page, key: "installs" | "restarts") =>
  page.evaluate((k) => (window as unknown as Record<string, number>)[k], key);

test("the desktop app downloads its newer version, then asks to restart now", async ({ page }) => {
  await desktopWithUpdate(page, "auto");
  await open(page);
  await expect(card(page).getByText("Salió APX 9.1.0")).toBeVisible();
  await card(page).getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await expect(dialog.getByText(/Salió APX 9\.1\.0 \(esta app es la 9\.0\.0\)/)).toBeVisible();
  await expect(dialog.getByText("feat: app updates")).toBeVisible();
  await dialog.getByRole("button", { name: "Actualizar ahora" }).click();
  await expect(dialog.getByText("APX 9.1.0 ya está descargado y listo. Reiniciá APX para usarlo.")).toBeVisible();
  await expect(dialog.getByText("Si elegís más tarde, se instala cuando salgas de APX.")).toBeVisible();
  await dialog.getByRole("button", { name: "Reiniciar ahora" }).click();
  await expect(dialog.getByText("Reiniciando APX con la versión nueva…")).toBeVisible();
  expect(await count(page, "installs")).toBe(1);
  expect(await count(page, "restarts")).toBe(1);
});

test("later: the dialog closes and the card offers the restart", async ({ page }) => {
  await desktopWithUpdate(page, "auto");
  await open(page);
  await expect(card(page).getByText("Salió APX 9.1.0")).toBeVisible();
  await card(page).getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await dialog.getByRole("button", { name: "Actualizar ahora" }).click();
  await dialog.getByRole("button", { name: "Más tarde" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(card(page).getByText("APX 9.1.0 está listo")).toBeVisible();
  await card(page).getByRole("button", { name: "Reiniciar ahora" }).click();
  await expect.poll(() => count(page, "restarts")).toBe(1);
  expect(await count(page, "installs")).toBe(1);
  expect(await count(page, "restarts")).toBe(1);
});

test("on macOS without a place it can replace, the new app is downloaded and opened for the owner to drag in", async ({
  page,
}) => {
  await desktopWithUpdate(page, "drag");
  await open(page);
  await expect(card(page).getByText("Salió APX 9.1.0")).toBeVisible();
  await card(page).getByRole("button", { name: "Ver novedades" }).click();
  const dialog = page.getByRole("dialog", { name: "Hay una versión nueva de APX" });
  await expect(dialog.getByText(/se abre para que la arrastres a Aplicaciones/)).toBeVisible();
  await dialog.getByRole("button", { name: "Descargar" }).click();
  await expect(dialog.getByText(/arrastralo a Aplicaciones/)).toBeVisible();
});
