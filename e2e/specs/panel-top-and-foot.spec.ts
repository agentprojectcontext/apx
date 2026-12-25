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

const box = async (page: Page, css: string) => {
  const b = await page.locator(css).first().boundingBox();
  if (!b) throw new Error(`${css} is not there`);
  return { ...b, right: b.x + b.width, middle: b.y + b.height / 2 };
};

for (const [where, os] of [
  ["a browser", undefined],
  ["the Mac app", "darwin"],
  ["the Windows app", "win32"],
] as const)
  test(`in ${where} a wide search has new chat beside it, and the fold button keeps its place and the keyboard`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await start(page, os);
    const mac = os === "darwin";
    const side = await box(page, ".sidebar");
    const search = await box(page, ".sidebar__search");
    const chat = await box(page, ".sidebar__newchat");
    expect(Math.abs(search.middle - chat.middle)).toBeLessThanOrEqual(1);
    expect(chat.width).toBe(34);
    // The two take the sidebar's width, and search the most of it.
    expect(chat.x - search.right).toBeLessThanOrEqual(8);
    expect(side.right - chat.right).toBeLessThanOrEqual(12);
    expect(search.width).toBeGreaterThan(side.width * 0.7);
    const arrows = () =>
      page
        .locator(".navarrows .apx-iconbtn")
        .evaluateAll((all) =>
          all.map((b) => [b.getAttribute("aria-label"), Math.round(b.getBoundingClientRect().left)]),
        );
    const open = await arrows();
    expect(open.map(([name]) => name)).toEqual([FOLD, "Atrás", "Adelante"]);
    if (mac) {
      // The Mac's own buttons end at 78, and search is under them.
      expect(open[0]?.[1]).toBeGreaterThanOrEqual(78);
      expect(search.y).toBeGreaterThanOrEqual(40);
      // And right under them, level with the page beside it: no empty band between.
      expect(search.y - (await box(page, ".topbar")).height).toBeLessThanOrEqual(1);
    } else expect(Math.abs(search.middle - (await box(page, ".topbar")).middle)).toBeLessThanOrEqual(1);
    // The bar's own controls are lower than it, all the same height.
    const heights = await page
      .locator(".topbar__right :is(.apx-iconbtn, .running, .attention, .usage-btn, .engine-usage-trigger):visible")
      .evaluateAll((all) => [...new Set(all.map((b) => b.getBoundingClientRect().height))]);
    expect(heights).toEqual([30]);
    await page.screenshot({ path: info.outputPath(`top-${os ?? "web"}.png`) });
    await page.getByRole("button", { name: FOLD, exact: true }).press("Enter");
    await expect(page.getByRole("button", { name: UNFOLD, exact: true })).toBeFocused();
    if (mac) await expect.poll(async () => (await arrows()).map(([, x]) => x)).toEqual(open.map(([, x]) => x));
    await page.screenshot({ path: info.outputPath(`top-${os ?? "web"}-folded.png`) });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: FOLD, exact: true })).toBeFocused();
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
