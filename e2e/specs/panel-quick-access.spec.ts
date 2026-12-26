// Quick access: the shortcuts the owner leaves at the end of the sidebar, to things that stay where they are.
import type { Page } from "@playwright/test";
import { expect, open, openSection, projectList, rpc, test } from "./kit.ts";

const list = (page: Page) => page.getByRole("group", { name: "Acceso rápido", exact: true });
const labels = (page: Page) => list(page).locator(".apx-nav__label").allTextContents();
const saved = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("apx.prefs") ?? "{}").quick as string[] | undefined);
const quick = (page: Page, quick: string[], extra: object = {}) =>
  page.addInitScript(
    (value) => {
      try {
        if (localStorage.getItem("apx.seeded")) return;
        localStorage.setItem("apx.seeded", "1");
        const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
        localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, ...value }));
      } catch {}
    },
    { quick, ...extra },
  );

const project = async (name: string) =>
  (await rpc<{ projects: { id: string; name: string }[] }>("projects.list")).projects.find((p) => p.name === name)
    ?.id ?? "";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("empty it says what to do; a project added from its menu shows, opens, and leaves the same way", async ({
  page,
}) => {
  const id = await project("Northwind");
  await open(page, "#view=tasks");
  await expect(list(page)).toContainText("Clic derecho en un proyecto, una app o una sesión para dejarlo acá.");
  const row = (await projectList(page)).locator(`[data-project-id="${id}"]`);
  await expect(row.getByRole("img", { name: "En acceso rápido" })).toHaveCount(0);
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Agregar a acceso rápido" }).click();
  await expect.poll(() => labels(page)).toEqual(["Northwind"]);
  // Kept by its id only, and still there after a reload.
  expect(await saved(page)).toEqual([`project:${id}`]);
  await page.reload();
  await list(page).getByRole("button", { name: "Northwind", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`project=${id}`));
  // It did not move: its own row is where it was, with the mark.
  const again = (await projectList(page)).locator(`[data-project-id="${id}"]`);
  await expect(again.getByRole("img", { name: "En acceso rápido" })).toBeVisible();
  await page.keyboard.press("Escape");
  await list(page).getByRole("button", { name: "Northwind", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Quitar de acceso rápido" }).click();
  await expect(list(page)).toContainText("Clic derecho en un proyecto");
});

test("an app, an engine's sessions and a chat go there too, in the order they are dragged to", async ({ page }) => {
  const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent", title: "Precios" });
  const app = await rpc<{ id: string }>("surfaces.show", {
    name: "quick-stock",
    title: "Control de stock",
    html: "<h1>Stock</h1>",
    thread: chat.id,
  });
  await rpc("surfaces.update", { surface: app.id, in_apps: true });
  await quick(page, [`chat:${chat.id}`, "project:p_gone", `app:${app.id}`]);
  await open(page, "#view=tasks");
  // What is gone does not show.
  await expect.poll(() => labels(page)).toEqual(["Precios", "Control de stock"]);
  // A chat's avatar names its agent before the title.
  const row = (name: string) => list(page).getByRole("button", { name: new RegExp(`${name}$`) });
  await row("Control de stock").dragTo(row("Precios"), { targetPosition: { x: 40, y: 3 } });
  await expect.poll(() => labels(page)).toEqual(["Control de stock", "Precios"]);
  const apps = await openSection(page, "Apps");
  await expect(apps.getByRole("img", { name: "En acceso rápido" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await row("Control de stock").click();
  await expect(page).toHaveURL(new RegExp(`app=${app.id}`));
  await row("Precios").click();
  await expect(page).toHaveURL(new RegExp(`thread=${chat.id}`));
  // Archived, it leaves by itself; back from the archive, so is its shortcut.
  await rpc("threads.update", { thread: chat.id, archived: true });
  await expect.poll(() => labels(page)).toEqual(["Control de stock"]);
  await rpc("threads.update", { thread: chat.id, archived: false });
  await expect.poll(() => labels(page)).toEqual(["Control de stock", "Precios"]);
  await rpc("surfaces.update", { surface: app.id, in_apps: false });
});

test("a project dragged from its list lands there", async ({ page }) => {
  const id = await project("Northwind");
  await open(page, "#view=tasks");
  const row = (await projectList(page)).locator(`[data-project-id="${id}"]`);
  await row.dragTo(list(page));
  await expect.poll(() => saved(page)).toEqual([`project:${id}`]);
});

test("an app dragged from its list lands there", async ({ page }) => {
  const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent" });
  const app = await rpc<{ id: string }>("surfaces.show", {
    name: "drag-stock",
    title: "Stock para arrastrar",
    html: "<h1>Stock</h1>",
    thread: chat.id,
  });
  await rpc("surfaces.update", { surface: app.id, in_apps: true });
  await open(page, "#view=tasks");
  const row = (await openSection(page, "Apps")).locator(`[data-app-id="${app.id}"]`);
  await row.dragTo(list(page));
  await expect.poll(() => saved(page)).toEqual([`app:${app.id}`]);
  await expect.poll(() => labels(page)).toEqual(["Stock para arrastrar"]);
  await rpc("surfaces.update", { surface: app.id, in_apps: false });
});

test("what cannot be used now is dimmed and says so", async ({ page }) => {
  const id = await project("Northwind");
  await page.route("**/rpc/projects.list", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const p of body.result.projects) if (p.id === id) p.present = false;
    await route.fulfill({ response, json: body });
  });
  await quick(page, [`project:${id}`]);
  await open(page, "#view=tasks");
  await expect(list(page).getByRole("button", { name: "Northwind · No está disponible ahora" })).toHaveClass(/is-off/);
});

test("it folds, hides from the same menu as the rest, and folded to icons keeps the names on hover", async ({
  page,
}) => {
  const id = await project("Northwind");
  await quick(page, [`project:${id}`]);
  await open(page, "#view=tasks");
  await list(page).getByRole("button", { name: "Acceso rápido", exact: true }).click();
  await expect(list(page).locator(".apx-nav")).toHaveCount(0);
  await list(page).getByRole("button", { name: "Acceso rápido", exact: true }).click();
  await list(page).getByRole("button", { name: "Acceso rápido", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Acceso rápido", exact: true }).click();
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator(".sidebar__nav").getByRole("button", { name: "Tareas" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Acceso rápido", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Plegar la barra", exact: true }).click();
  const icon = page.locator(".sidebar .quick").getByRole("button", { name: "Northwind", exact: true });
  await icon.hover();
  await expect(page.locator(".apx-tooltip", { hasText: "Northwind" })).toBeVisible();
  await icon.click();
  await expect(page).toHaveURL(new RegExp(`project=${id}`));
});
