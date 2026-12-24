import type { Page } from "@playwright/test";
import { expect, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});

async function start(page: Page, os?: "darwin" | "win32") {
  if (os)
    await page.addInitScript((platform) => {
      Object.assign(window, { apxDesktop: { platform, setBrowserBounds() {}, isFullScreen: () => false } });
    }, os);
  await page.goto("/?lang=es");
  await page
    .getByRole("button", { name: /^Inbox/ })
    .first()
    .waitFor();
}

const FOLD = "Plegar la barra";
const UNFOLD = "Abrir la barra";

/** The top row's controls from left to right, with where each one sits. */
const topRow = (page: Page, fold: string) =>
  page.evaluate((fold) => {
    const boxes = [...document.querySelectorAll<HTMLElement>(".sidebar__top button, .topbar .navarrows button")].map(
      (b) => ({ name: b.getAttribute("aria-label"), box: b.getBoundingClientRect() }),
    );
    boxes.sort((a, b) => a.box.left - b.box.left);
    const button = boxes.find((b) => b.name === fold)?.box;
    const edge = document.querySelector(".sidebar")?.getBoundingClientRect().right ?? 0;
    return {
      names: boxes.map((b) => b.name),
      left: boxes[0]?.box.left ?? 0,
      middles: boxes.map((b) => Math.round(b.box.top + b.box.height / 2)),
      // From the sidebar's edge to the near side of the button, on whichever side of it the button is.
      toEdge: button ? Math.min(Math.abs(edge - button.right), Math.abs(button.left - edge)) : -1,
    };
  }, fold);

for (const [where, os] of [
  ["a browser", undefined],
  ["the Mac app", "darwin"],
  ["the Windows app", "win32"],
] as const)
  test(`in ${where} the top row is search, fold, back and forward, in one line, open and folded`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await start(page, os);
    const mac = os === "darwin";
    const check = async (fold: string, near: number) => {
      const row = await topRow(page, fold);
      expect(row.names).toEqual(["Buscar", fold, "Atrás", "Adelante"]);
      expect(Math.max(...row.middles) - Math.min(...row.middles)).toBeLessThanOrEqual(1);
      expect(row.toEdge).toBeLessThanOrEqual(near);
      // The Mac's own buttons end at 78.
      if (mac) expect(row.left).toBeGreaterThanOrEqual(78);
    };
    await check(FOLD, 8);
    await page.getByRole("button", { name: FOLD, exact: true }).press("Enter");
    // Folded on a Mac its own buttons and search come first: it cannot sit closer than that.
    await check(UNFOLD, mac ? 80 : 8);
    // The button moved to the other bar and kept the keyboard: the same key opens it again.
    await expect(page.getByRole("button", { name: UNFOLD, exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: FOLD, exact: true })).toBeFocused();
    await check(FOLD, 8);
  });

test("search and new chat still open from the sidebar, open and folded", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  for (const next of [FOLD, UNFOLD]) {
    await page.locator(".sidebar__top").getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Buscar", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".sidebar").getByRole("combobox", { name: "Nuevo chat", exact: true }).click();
    await expect(page.locator(".newchat")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: next, exact: true }).click();
  }
});

test("the folded sidebar's foot keeps every icon whole and apart, in a short window too", async ({ page }) => {
  const gb = 1024 ** 3;
  await page.route("**/rpc/desktop.install_status", (route) =>
    route.fulfill({ json: { ok: true, result: { available: true, installed: true, phase: "idle", received: 0 } } }),
  );
  await page.route("**/rpc/storage.status", (route) =>
    route.fulfill({
      json: { ok: true, result: { free_bytes: 2 * gb, total_bytes: 500 * gb, low: true, threshold_bytes: 5 * gb } },
    }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  await page.locator('[data-card="disk"]').getByRole("button", { name: "Cerrar", exact: true }).click();
  await page.getByRole("button", { name: FOLD, exact: true }).click();
  await expect(page.getByTestId("disk-mark")).toBeVisible();
  for (const height of [900, 600, 480, 400]) {
    await page.setViewportSize({ width: 1440, height });
    const seen = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".desktop-launch button, .sidebar__foot button")].map(
        (b) => b.getBoundingClientRect(),
      );
      boxes.sort((a, b) => a.top - b.top);
      return {
        count: boxes.length,
        gaps: boxes.slice(1).map((b, i) => b.top - (boxes[i]?.bottom ?? 0)),
        heights: boxes.map((b) => b.height),
        first: boxes[0]?.top ?? 0,
        last: boxes.at(-1)?.bottom ?? 0,
        list: document.querySelector(".sidebar__scroll")?.getBoundingClientRect().bottom ?? 0,
      };
    });
    // Open desktop, the disk, help, the APX in use and the account.
    expect(seen.count, `${height}`).toBe(5);
    expect(Math.min(...seen.gaps), `${height}: apart`).toBeGreaterThanOrEqual(0);
    expect(Math.min(...seen.heights), `${height}: whole`).toBeGreaterThanOrEqual(38);
    expect(seen.last, `${height}: inside the window`).toBeLessThanOrEqual(height);
    expect(seen.first, `${height}: under the menu`).toBeGreaterThanOrEqual(seen.list);
  }
});
