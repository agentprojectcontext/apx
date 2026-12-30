import type { Page } from "@playwright/test";
import { chatPane, createSplitChats, dragChat } from "../split-chats.test-support.ts";
import { expect, open, rpc, test } from "./kit.ts";

test.use({ viewport: { width: 1920, height: 1080 } });
test.beforeAll(async () => {
  await rpc("setup.finish");
});

const composer = (page: Page, id: string) => chatPane(page, id).getByRole("textbox", { name: /^Escribile a/ });

async function windows(page: Page) {
  return page
    .locator("[data-chat-pane]:visible")
    .evaluateAll((els) =>
      els.map((el) => ({ id: el.getAttribute("data-chat-pane"), rect: el.getBoundingClientRect().toJSON() })),
    );
}

test("expand a secondary view by keyboard and restore the original four windows and their drafts", async ({ page }) => {
  const [a, b, c, d] = await createSplitChats();
  await open(page, `#thread=${a}`);
  const expand = chatPane(page, b).getByRole("button", { name: "Expandir vista dividida" });
  await expect(page.getByRole("button", { name: "Expandir vista dividida" })).toHaveCount(0);
  for (const id of [b, c, d]) {
    await page.locator(`[data-chat-drag="${id}"] .apx-convrow`).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
    await expect(composer(page, id)).toBeVisible();
  }
  await composer(page, d).fill("First note in the checklist");
  await composer(page, d).press("Enter");
  await expect(chatPane(page, d).getByText("Got it: First note in the checklist", { exact: true })).toBeVisible();
  await composer(page, d).fill("The next note is still a draft");
  await composer(page, a).fill("Planning draft stays here");
  const dividers = page.locator(".chatpanes").getByRole("separator", { name: "Cambiar el tamaño de las ventanas" });
  const equal = await windows(page);
  await dividers.and(page.locator('[aria-orientation="vertical"]')).first().press("ArrowLeft");
  await dividers.and(page.locator('[aria-orientation="horizontal"]')).first().press("ArrowUp");
  const arranged = await windows(page);
  expect(arranged).toHaveLength(4);
  expect(arranged).not.toEqual(equal);

  // Tab from the window's move handle; the action must reveal itself without a mouse hover.
  await page.mouse.move(8, 60);
  await expect(expand).toHaveCSS("opacity", "0");
  await chatPane(page, b).getByRole("button", { name: "Mover Acme notes" }).focus();
  await page.keyboard.press("Tab");
  await expect(expand).toBeFocused();
  await expect(expand).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  const restore = chatPane(page, b).getByRole("button", { name: "Mostrar 3 vistas ocultas" });
  await expect(restore).toBeFocused();
  await expect(restore).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-chat-pane]:visible")).toHaveCount(1);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(4);
  await expect(dividers).toHaveCount(0);
  expect(await chatPane(page, b).boundingBox()).toEqual(await page.locator(".chatpanes").boundingBox());
  await composer(page, b).fill("A draft in the expanded view");
  await page.screenshot({ path: test.info().outputPath("expanded-three-hidden-es.png") });
  await restore.click();
  await expect.poll(() => windows(page)).toEqual(arranged);
  await expect(composer(page, a)).toHaveValue("Planning draft stays here");
  await expect(composer(page, d)).toHaveValue("The next note is still a draft");
  await expect(composer(page, b)).toHaveValue("A draft in the expanded view");
  await expect(chatPane(page, d).getByText("Got it: First note in the checklist", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("restored-four-es.png") });
});

test("hover reveals the control without moving the title; the count is singular with two views", async ({ page }) => {
  const [a, b, c] = await createSplitChats();
  await open(page, `#thread=${a}`);
  await dragChat(page, b);
  await page.getByRole("separator", { name: "Cambiar el tamaño de las ventanas" }).press("ArrowLeft");
  const pane = chatPane(page, a);
  const title = pane.locator(".chatpane__name");
  const expand = pane.getByRole("button", { name: "Expandir vista dividida" });
  const close = pane.getByRole("button", { name: "Cerrar ventana: Northwind planning" });
  const before = await windows(page);
  const titleBefore = await title.boundingBox();
  const closeBefore = await close.boundingBox();
  await page.mouse.move(8, 60);
  await expect(expand).toHaveCSS("opacity", "0");
  await title.hover();
  await expect(expand).toHaveCSS("opacity", "1");
  expect(await title.boundingBox()).toEqual(titleBefore);
  expect(await close.boundingBox()).toEqual(closeBefore);
  await expand.hover();
  await expect(page.locator(".apx-tooltip[data-open]")).toHaveText("Expandir vista dividida");
  await page.screenshot({ path: test.info().outputPath("expand-on-hover-es.png") });
  await expand.click();
  const restore = pane.getByRole("button", { name: "Mostrar 1 vista oculta" });
  await expect(restore).toBeVisible();
  await expect(chatPane(page, b)).toBeHidden();
  await expect(close).toHaveCount(0);
  const more = pane.getByRole("button", { name: "Más", exact: true });
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Renombrar" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Sacar de la vista dividida" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const row = page.locator(`[data-chat-drag="${a}"] .apx-convrow`);
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Renombrar" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Sacar de la vista dividida" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // If the window shrinks while expanded, there is still a way to leave the mode.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(restore).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("expanded-narrow-es.png") });
  await pane.getByRole("button", { name: "Abrir panel lateral" }).click();
  await page.getByRole("menuitem", { name: "Archivos", exact: true }).click();
  const closePanel = page.getByRole("button", { name: "Cerrar panel" });
  await expect(closePanel).toBeVisible();
  await restore.click();
  await expect(restore).toHaveCount(0);
  await closePanel.click();
  await expect(composer(page, a)).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect.poll(() => windows(page)).toEqual(before);

  await title.hover();
  await expand.click();
  await expect(restore).toBeVisible();
  await page.reload();
  await expect(restore).toHaveCount(0);
  await expect.poll(() => windows(page)).toEqual(before);

  await title.hover();
  await expand.click();
  await page.locator(`[data-chat-drag="${c}"] .apx-convrow`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
  await expect(chatPane(page, c).getByRole("button", { name: "Mostrar 2 vistas ocultas" })).toBeVisible();
  await expect(page.locator("[data-chat-pane]:visible")).toHaveCount(1);
  await page.locator(`[data-chat-drag="${a}"] .apx-convrow`).click();
  await pane.getByRole("button", { name: "Mostrar 2 vistas ocultas" }).click();
  await expect(page.locator("[data-chat-pane]:visible")).toHaveCount(3);
});
