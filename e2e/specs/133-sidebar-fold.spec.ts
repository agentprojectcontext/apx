import type { Page } from "@playwright/test";
import { expect, open, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});

const edge = (page: Page) =>
  page.getByRole("separator", { name: "Plegar o cambiar el ancho de la barra", exact: true });
const sidebarWidth = (page: Page) =>
  page.locator(".sidebar").evaluate((el) => Math.round(el.getBoundingClientRect().width));

/** Presses the sidebar's edge and moves it `dx` pixels in steps, like a hand would. */
async function dragEdge(page: Page, dx: number) {
  const box = await edge(page).boundingBox();
  if (!box) throw new Error("No sidebar edge");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(x + (dx * i) / 12, y);
  await page.mouse.up();
}

test("search and new chat lead the sidebar, the APX in use closes it, and the top bar keeps to what goes on", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const sidebar = page.locator(".sidebar");
  const bar = page.locator(".topbar");
  const y = async (name: string | RegExp) =>
    (await sidebar.getByRole("button", { name }).first().boundingBox())?.y ?? -1;
  const inbox = await y(/^Inbox/);
  expect(await y(/^Buscar/)).toBeLessThan(inbox);
  expect(await y(/^Tareas/)).toBeGreaterThan(inbox);
  expect(await y(/^Cuenta/)).toBeGreaterThan(inbox);
  // The bar over the page starts beside the sidebar, and its last controls are the super-agent's.
  const [side, over] = await Promise.all([sidebar.boundingBox(), bar.boundingBox()]);
  expect(side?.y).toBe(0);
  expect(over?.x).toBe((side?.x ?? 0) + (side?.width ?? 0));
  await expect(bar.locator(".topbar__right > :last-child")).toHaveClass(/topbar__super/);
  const server = sidebar.getByRole("button", { name: "APX en uso: Local", exact: true });
  // Its list: this computer, checked, and how to connect another one (a browser says where that is done).
  await server.click();
  const list = page.getByRole("dialog", { name: "APX en uso: Local" });
  await expect(list.getByText("Esta computadora")).toBeVisible();
  await list.getByRole("button", { name: "Conectar servidor remoto" }).click();
  await expect(list.getByRole("button", { name: "Conectar servidor remoto" })).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  for (const width of [900, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(server).toBeVisible();
    await expect(bar.locator(".topbar__super")).toBeVisible();
  }
});

test("a click on the sidebar's edge folds and unfolds it, keeping the width the owner chose", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const sidebar = page.locator(".sidebar");
  await expect(sidebar).not.toHaveClass(/is-rail/);
  await dragEdge(page, 64);
  const chosen = await sidebarWidth(page);
  expect(chosen).toBeGreaterThan(280);
  // The list's scrollbar sits left of the edge, where a hand can grab it.
  const [list, grip] = await Promise.all([page.locator(".sidebar__scroll").boundingBox(), edge(page).boundingBox()]);
  expect(list && grip && list.x + list.width <= grip.x).toBe(true);
  // Hovering the edge says what a click does.
  await page.mouse.move(700, 400);
  await edge(page).hover();
  await expect(page.getByText("Clic para plegar la barra · arrastrá para cambiar el ancho")).toBeVisible();
  await edge(page).click();
  await expect(sidebar).toHaveClass(/is-rail/);
  expect(await sidebarWidth(page)).toBe(52);
  await page.reload();
  await expect(sidebar).toHaveClass(/is-rail/);
  await edge(page).click();
  await expect(sidebar).not.toHaveClass(/is-rail/);
  expect(await sidebarWidth(page)).toBe(chosen);
  // From the keyboard: Enter folds and unfolds it too.
  await edge(page).focus();
  await page.keyboard.press("Enter");
  await expect(sidebar).toHaveClass(/is-rail/);
  await page.keyboard.press("Enter");
  await expect(sidebar).not.toHaveClass(/is-rail/);
  expect(await sidebarWidth(page)).toBe(chosen);
});

test("dragging the sidebar's edge past halfway to the rail snaps it closed, and out again opens it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const sidebar = page.locator(".sidebar");
  const start = await sidebarWidth(page);
  // Narrower than the minimum, but not halfway to the rail: it stops at the minimum.
  await dragEdge(page, 200 - start - 50);
  await expect(sidebar).not.toHaveClass(/is-rail/);
  expect(await sidebarWidth(page)).toBe(200);
  await dragEdge(page, start - 200);
  expect(await sidebarWidth(page)).toBe(start);
  await dragEdge(page, -(start - 100));
  await expect(sidebar).toHaveClass(/is-rail/);
  expect(await sidebarWidth(page)).toBe(52);
  // It still remembers the width it had for a click.
  await edge(page).click();
  expect(await sidebarWidth(page)).toBe(start);
  await edge(page).click();
  await expect(sidebar).toHaveClass(/is-rail/);
  await dragEdge(page, 180);
  await expect(sidebar).not.toHaveClass(/is-rail/);
  expect(await sidebarWidth(page)).toBeGreaterThanOrEqual(200);
});

test("a window narrow enough for the rail opens the sidebar from its edge, and a phone keeps the rail", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const sidebar = page.locator(".sidebar");
  await expect(sidebar).toHaveClass(/is-rail/);
  await edge(page).click();
  await expect(sidebar).not.toHaveClass(/is-rail/);
  await page.setViewportSize({ width: 1440, height: 800 });
  await edge(page).click();
  await expect(sidebar).toHaveClass(/is-rail/);
  await edge(page).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  // Unfolded in a wide window: a narrower one folds it on its own again.
  await expect(sidebar).toHaveClass(/is-rail/);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(sidebar).toHaveClass(/is-rail/);
  await expect(edge(page)).toHaveCount(0);
});

test("in the rail the projects are one icon whose list opens beside it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const sidebar = page.locator(".sidebar");
  await expect(sidebar).toHaveClass(/is-rail/);
  await expect(sidebar.locator("[data-project-id]")).toHaveCount(0);
  await sidebar.getByRole("button", { name: "Proyectos", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Proyectos" });
  await expect(list.locator('[data-project-id="~default"]')).toBeVisible();
  await expect(list.getByRole("button", { name: "Nuevo proyecto" })).toBeVisible();
});

test.describe("recent chats", () => {
  test.use({ recentChats: true });

  test("the last five chats are a click away from any screen, and fold away", async ({ page }) => {
    const ids: string[] = [];
    for (const title of ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis"])
      ids.push(
        (
          await rpc<{ id: string }>("threads.create", {
            kind: "loose",
            agent_id: "superagent",
            title: `Reciente ${title}`,
          })
        ).id,
      );
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "#view=tasks");
    const rows = page.locator(".sidebar [data-recent-chat]");
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toContainText("Reciente Seis");
    await rows.first().getByRole("button").click();
    await expect(page).toHaveURL(new RegExp(`#thread=${ids.at(-1)}`));
    // The open chat is marked on its own row, and the Inbox says it is the screen they are on.
    await expect(rows.first().locator(".apx-nav")).toHaveClass(/is-active/);
    await expect(page.locator(".sidebar__nav").getByRole("button", { name: /^Inbox/ })).toHaveClass(/is-active/);
    await page.getByRole("button", { name: "Chats recientes", exact: true }).click();
    await expect(rows).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("button", { name: "Chats recientes", exact: true })).toBeVisible();
    await expect(rows).toHaveCount(0);
  });
});

test("on a Mac, folding the sidebar leaves its button and the arrows where they were", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { apxDesktop: { platform: "darwin", setBrowserBounds() {}, isFullScreen: () => false } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?lang=es");
  const at = () =>
    page
      .locator(".navarrows .apx-iconbtn")
      .evaluateAll((all) => all.map((b) => JSON.stringify(b.getBoundingClientRect())));
  await page.getByRole("button", { name: "Plegar la barra", exact: true }).waitFor();
  const open = await at();
  expect(open).toHaveLength(3);
  await page.getByRole("button", { name: "Plegar la barra", exact: true }).click();
  await page.getByRole("button", { name: "Abrir la barra", exact: true }).waitFor();
  await expect.poll(at).toEqual(open);
});
