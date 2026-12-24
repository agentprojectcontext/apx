// The sidebar's menu: a few rows in sight and the rest under "Más", in one order the owner sets by dragging.
import type { Page } from "@playwright/test";
import { expect, menuRow, open, test } from "./kit.ts";

const nav = (page: Page) => page.locator(".sidebar__nav");
const more = (page: Page) => nav(page).getByRole("button", { name: /^(Más|Menos)/, includeHidden: true });
/** The rows in sight, "Más" among them, by their names. */
const names = (page: Page) =>
  nav(page)
    .locator(".sidebar-reorder:not(.is-folded):not(.is-empty)")
    .evaluateAll((rows) =>
      rows.map(
        (row) =>
          row.querySelector(".apx-nav__label")?.textContent ?? row.querySelector("button")?.getAttribute("aria-label"),
      ),
    );
const FIRST = ["Inbox", "Tareas", "Flows", "Rutinas", "Recursos", "Archivos"];

const prefs = (page: Page, value: object) =>
  page.addInitScript((value) => {
    try {
      if (!localStorage.getItem("apx.seeded")) localStorage.setItem("apx.prefs", JSON.stringify(value));
      localStorage.setItem("apx.seeded", "1");
    } catch {}
  }, value);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("six rows are in sight; Más unfolds the rest in place and Menos folds them", async ({ page }) => {
  await open(page);
  await expect.poll(() => names(page)).toEqual([...FIRST, "Más"]);
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  await more(page).click();
  await expect(more(page)).toHaveAttribute("aria-expanded", "true");
  await expect(nav(page).getByRole("button", { name: /^Proyectos/ })).toBeVisible();
  const open_ = await names(page);
  expect(open_.slice(0, 7)).toEqual([...FIRST, "Menos"]);
  expect(open_).toEqual(
    expect.arrayContaining(["Marketplace", "Memoria", "Proyectos", "Sesiones externas", "Canales"]),
  );
  // In place: no menu beside it, and its rows line up with the ones above.
  await expect(page.locator(".apx-popover")).toHaveCount(0);
  const [first, late] = await Promise.all([
    nav(page).getByRole("button", { name: "Tareas" }).boundingBox(),
    nav(page).getByRole("button", { name: "Memoria" }).boundingBox(),
  ]);
  expect(late?.x).toBe(first?.x);
  expect(late?.height).toBe(first?.height);
  await more(page).click();
  await expect.poll(() => names(page)).toEqual([...FIRST, "Más"]);
});

test("unfolded, it folds by itself once nobody uses it", async ({ page }) => {
  await page.clock.install();
  await open(page);
  await more(page).click();
  await expect(more(page)).toHaveText(/Menos/);
  // The pointer rests on it: it stays, however long.
  await page.clock.runFor(20_000);
  await expect(more(page)).toHaveText(/Menos/);
  await page.mouse.move(900, 500);
  await page.clock.runFor(6_000);
  await expect(more(page)).toHaveText(/Menos/);
  await page.clock.runFor(4_000);
  await expect(more(page)).toHaveText(/Más/);

  // The keyboard is in it, then one of its menus is open: neither folds it.
  await more(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.clock.runFor(20_000);
  await expect(more(page)).toHaveText(/Menos/);
  await nav(page).getByRole("button", { name: "Memoria" }).click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.move(900, 500);
  await page.clock.runFor(20_000);
  await expect(more(page)).toHaveText(/Menos/);
});

test("a row dragged across Más changes side, folded or not, and stays there", async ({ page }) => {
  await open(page);
  await expect.poll(() => names(page)).toEqual([...FIRST, "Más"]);
  // Onto the folded "Más": inside.
  await nav(page).getByRole("button", { name: "Flows" }).dragTo(more(page));
  await expect.poll(() => names(page)).toEqual([...FIRST.filter((n) => n !== "Flows"), "Más"]);
  // Out of it, to the second place.
  await (await menuRow(page, "Memoria")).dragTo(nav(page).getByRole("button", { name: "Tareas" }), {
    targetPosition: { x: 40, y: 4 },
  });
  const above = ["Inbox", "Memoria", "Tareas", "Rutinas", "Recursos", "Archivos"];
  await expect.poll(async () => (await names(page)).slice(0, 7)).toEqual([...above, "Menos"]);
  await page.reload();
  await expect.poll(() => names(page)).toEqual([...above, "Más"]);
});

test("an order saved before Más existed is kept, and a hidden row keeps its place in it", async ({ page }) => {
  const navOrder = ["projects", "inbox", "apps", "memory", "tasks", "flows", "routines", "files", "resources"];
  await prefs(page, { language: "es", panelMode: "advanced", chatsFolded: true, navOrder, navHidden: ["inbox"] });
  await page.goto("/");
  await expect
    .poll(() => names(page))
    .toEqual(["Proyectos", "Agentes", "Sombreros", "Apps", "Memoria", "Tareas", "Más"]);
  await nav(page).getByRole("button", { name: "Tareas" }).dragTo(more(page));
  await nav(page).getByRole("button", { name: "Memoria" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Inbox", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect
    .poll(() => names(page))
    .toEqual(["Proyectos", "Agentes", "Sombreros", "Inbox", "Apps", "Memoria", "Más"]);
});

test("the row of the screen in sight stays out of Más while they are there", async ({ page }) => {
  await open(page);
  await (await menuRow(page, "Memoria")).click();
  await more(page).click();
  await expect.poll(() => names(page)).toEqual([...FIRST, "Más", "Memoria"]);
  await nav(page).getByRole("button", { name: "Tareas" }).click();
  await expect.poll(() => names(page)).toEqual([...FIRST, "Más"]);
});

test("folded to icons, Más unfolds icons in place, clear of the foot in a short window", async ({ page }) => {
  await prefs(page, { language: "es", panelMode: "advanced", chatsFolded: true, sidebarCollapsed: true });
  for (const height of [700, 480]) {
    await page.setViewportSize({ width: 1440, height });
    await page.goto("/");
    await expect.poll(() => names(page)).toEqual([...FIRST, "Más"]);
    await more(page).click();
    await expect.poll(async () => (await names(page)).length).toBeGreaterThan(10);
    const gap = await page.evaluate(() => {
      const list = document.querySelector(".sidebar__scroll")?.getBoundingClientRect();
      const foot = document.querySelector(".sidebar__foot")?.getBoundingClientRect();
      return (foot?.top ?? 0) - (list?.bottom ?? 0);
    });
    expect(gap, `${height}`).toBeGreaterThanOrEqual(0);
    // The last one is reached by scrolling, not covered.
    await (await menuRow(page, "Apps")).click();
    await page.keyboard.press("Escape");
  }
});

test("the menu that hides rows starts at its words, with the check at the end", async ({ page }) => {
  await open(page);
  await nav(page).getByRole("button", { name: "Tareas" }).click({ button: "right" });
  const item = page.getByRole("menuitem", { name: "Tareas", exact: true });
  const lead = await item.evaluate((el) => {
    const text = el.querySelector(".apx-menu__text")?.getBoundingClientRect();
    return (text?.left ?? 0) - el.getBoundingClientRect().left;
  });
  expect(lead).toBeLessThanOrEqual(12);
  await expect(item.locator(".apx-menu__check")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Acceso rápido", exact: true })).toBeVisible();
});
