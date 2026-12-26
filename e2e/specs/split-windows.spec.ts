import type { Page } from "@playwright/test";
import { createSplitChats as chats, dragChat, moveWindow, chatPane as pane } from "../split-chats.test-support.ts";
import { expect, open, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});

const rect = (page: Page, id: string) =>
  pane(page, id).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  });
const lefts = async (page: Page, ids: string[]) =>
  (await Promise.all(ids.map(async (id) => ({ id, x: (await rect(page, id)).x }))))
    .sort((p, q) => p.x - q.x)
    .map((p) => p.id);

test("chats open on every side of a window and the arrangement comes back after a reload", async ({ page }) => {
  const [a, b, c, d] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await dragChat(page, b);
  await dragChat(page, c, { to: a, zone: "bottom" });
  await dragChat(page, d, { to: b, zone: "top", preview: test.info().outputPath("drop-above.png") });
  await expect(page.locator("[data-chat-pane]")).toHaveCount(4);
  const before = { a: await rect(page, a), b: await rect(page, b), c: await rect(page, c), d: await rect(page, d) };
  expect(before.a.bottom).toBeLessThan(before.c.y + 1);
  expect(before.a.x).toBe(before.c.x);
  expect(before.d.bottom).toBeLessThan(before.b.y + 1);
  expect(before.a.right).toBeLessThan(before.b.x + 1);
  await page.screenshot({ path: test.info().outputPath("four-windows.png") });

  await page.reload();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(4);
  await expect.poll(async () => JSON.stringify(await rect(page, c))).toBe(JSON.stringify(before.c));
  expect(await rect(page, d)).toEqual(before.d);
});

test("an arrangement kept as a plain list of chats opens as a row; anything unreadable opens one chat", async ({
  page,
}) => {
  const [a, b] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate((ids) => localStorage.setItem("apx.splitWindows", JSON.stringify(ids)), [a, b]);
  await page.reload();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  expect(await lefts(page, [b, a])).toEqual([a, b]);
  await page.evaluate(() => localStorage.setItem("apx.splitWindows", "{not json"));
  await page.reload();
  await expect(pane(page, a)).toBeVisible();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(1);
});

test("with no room left an edge says so, the drop replaces that chat and the menu cannot offer it", async ({
  page,
}) => {
  const [a, b, c, d, e] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await dragChat(page, b);
  await dragChat(page, c, { to: a, zone: "bottom" });
  await dragChat(page, d, { to: b, zone: "bottom" });
  await expect(page.locator("[data-chat-pane]")).toHaveCount(4);
  const source = await page.locator(`[data-chat-drag="${e}"] .apx-convrow`).boundingBox();
  const target = await pane(page, b).boundingBox();
  if (!source || !target) throw new Error("The row and the window must be visible");
  await page.mouse.move(source.x + 20, source.y + 10);
  await page.mouse.down();
  await page.mouse.move(source.x + 40, source.y + 10, { steps: 3 });
  await page.mouse.move(target.x + target.width - 10, target.y + target.height / 2, { steps: 5 });
  await expect(page.locator(".chatpanes__drop")).toContainText("No entra otra ventana");
  await page.screenshot({ path: test.info().outputPath("no-room.png") });
  await page.mouse.up();
  await expect(pane(page, e)).toBeVisible();
  await expect(pane(page, b)).toHaveCount(0);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(4);
  await page.locator(`[data-chat-drag="${b}"] .apx-convrow`).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Abrir en vista dividida" })).toBeDisabled();
});

test("a window moves by dragging its handle and with the arrow keys", async ({ page }) => {
  const [a, b, c] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await dragChat(page, b);
  await dragChat(page, c);
  await pane(page, a)
    .getByRole("textbox", { name: /^Escribile a/ })
    .fill("Moves with its window");
  await moveWindow(page, a, c, "right");
  await expect.poll(() => lefts(page, [a, b, c])).toEqual([b, c, a]);
  const grip = pane(page, a).getByRole("button", { name: "Mover Northwind planning" });
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => lefts(page, [a, b, c])).toEqual([b, a, c]);
  await expect(grip).toBeFocused();
  await expect(pane(page, a).getByRole("textbox", { name: /^Escribile a/ })).toHaveValue("Moves with its window");
});

test("a chat already open is never offered split view again; its menus take it out instead", async ({ page }) => {
  const [a, b] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const menu = async (id: string) => {
    await page.locator(`[data-chat-drag="${id}"] .apx-convrow`).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Renombrar", exact: true })).toBeVisible();
  };
  await menu(a);
  await expect(page.getByRole("menuitem", { name: "Abrir en vista dividida" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Sacar de la vista dividida" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menu(b);
  await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  await menu(a);
  await expect(page.getByRole("menuitem", { name: "Abrir en vista dividida" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Sacar de la vista dividida" })).toBeVisible();
  await page.keyboard.press("Escape");
  await pane(page, b).getByRole("button", { name: "Más", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Abrir en vista dividida" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Sacar de la vista dividida" }).click();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(1);
  await expect(pane(page, a)).toBeVisible();
});

test("a side panel opens beside the window it belongs to and closes with it", async ({ page }) => {
  const [a, b] = await chats();
  await open(page, `#thread=${a}&panel=files`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(page.locator(".sidepanel")).toBeVisible();
  await dragChat(page, b);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  const sideA = page.locator(`[data-pane-side="${a}"]`);
  await expect(sideA.locator(".sidepanel")).toBeVisible();
  const side = await sideA.boundingBox();
  const left = await rect(page, a);
  const right = await rect(page, b);
  if (!side) throw new Error("The side panel must be visible");
  expect(Math.abs(side.x - left.right)).toBeLessThan(2);
  expect(side.x + side.width).toBeLessThan(right.x + 1);

  // Focus moves to the other window: the first keeps its panel.
  await pane(page, b)
    .getByRole("textbox", { name: /^Escribile a/ })
    .click();
  await expect(sideA.locator(".sidepanel")).toBeVisible();
  await pane(page, b).getByRole("button", { name: "Abrir panel lateral" }).click();
  await page.getByRole("menuitem", { name: "Archivos", exact: true }).click();
  const sideB = page.locator(`[data-pane-side="${b}"]`);
  await expect(sideB.locator(".sidepanel")).toBeVisible();
  await expect(page.locator(".sidepanel")).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath("panels-beside-windows.png") });
  // Both panels do not fit beside their windows: the first keeps its own beside it, the other lies over its chat and
  // leaves the window's bar free. Focusing a window never moves them.
  await expect(sideB).toHaveClass(/is-float/);
  await expect(pane(page, b).getByText("Escribí abajo para empezar.")).toBeVisible();
  const kept = await sideA.boundingBox();
  await pane(page, a)
    .getByRole("textbox", { name: /^Escribile a/ })
    .click();
  expect(await sideA.boundingBox()).toEqual(kept);

  await pane(page, a).getByRole("button", { name: "Cerrar ventana: Northwind planning" }).click();
  await expect(sideA).toHaveCount(0);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(1);
  await expect(page.locator(".sidepanel")).toHaveCount(1);
});
