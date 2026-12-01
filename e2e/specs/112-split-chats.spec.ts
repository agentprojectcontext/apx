import { createSplitChats as chats, dragChat, chatPane as pane } from "../split-chats.test-support.ts";
import { expect, open, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});

test("dragging opens three independent chats, rejects a fourth, sends to each thread and closes back to one", async ({
  page,
}) => {
  const [a, b, c, d] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1560, height: 960 });
  const box = (id: string) => pane(page, id).getByRole("textbox", { name: /^Escribile a/ });
  await box(a).fill("Draft for Northwind");
  const firstComposer = await box(a).elementHandle();
  await dragChat(page, b, test.info().outputPath("split-drop-target.png"));
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  expect(await firstComposer?.evaluate((el) => el.isConnected)).toBe(true);
  await expect(box(a)).toHaveValue("Draft for Northwind");
  await box(b).fill("Draft for Acme");
  await dragChat(page, c);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(3);
  await box(c).fill("Draft for release");
  await dragChat(page, d);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(3);
  await dragChat(page, a);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(3);

  for (const [id, words] of [
    [b, "Draft for Acme"],
    [a, "Draft for Northwind"],
    [c, "Draft for release"],
  ] as const) {
    await expect(box(id)).toHaveValue(words);
    await box(id).press("Enter");
    await expect(pane(page, id).locator(".transcript").getByText(`Got it: ${words}`, { exact: true })).toBeVisible();
    for (const other of [a, b, c].filter((next) => next !== id))
      await expect(pane(page, other).locator(".transcript").getByText(words, { exact: true })).toHaveCount(0);
  }
  await box(a).fill("Keep Northwind");
  await box(c).fill("Keep release");
  await page.screenshot({ path: test.info().outputPath("three-chats.png") });
  await pane(page, b).getByRole("button", { name: "Cerrar panel: Acme notes" }).click();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  await expect(box(a)).toHaveValue("Keep Northwind");
  await expect(box(c)).toHaveValue("Keep release");
  await pane(page, a).getByRole("button", { name: "Cerrar panel: Northwind planning" }).click();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(1);
  await expect(box(c)).toHaveValue("Keep release");
  await expect(
    pane(page, c).locator(".transcript").getByText("Got it: Draft for release", { exact: true }),
  ).toBeVisible();
  await box(c).fill("Single chat still works");
  await box(c).press("Enter");
  await expect(
    pane(page, c).locator(".transcript").getByText("Got it: Single chat still works", { exact: true }),
  ).toBeVisible();
});

test("scrolling and an incoming response stay with their own pane", async ({ page }) => {
  const [a, b, c] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1560, height: 960 });
  const box = (id: string) => pane(page, id).getByRole("textbox", { name: /^Escribile a/ });
  const long = Array.from({ length: 70 }, (_, i) => `Planning item ${i}: review this milestone before launch.`).join(
    "\n\n",
  );
  await box(a).fill(long);
  await box(a).press("Enter");
  await expect(pane(page, a).locator(".transcript")).toContainText("Got it:");
  await dragChat(page, b);
  await box(b).fill(long);
  await box(b).press("Enter");
  await expect(pane(page, b).locator(".transcript")).toContainText("Got it:");
  await dragChat(page, c);
  const scrollA = pane(page, a).locator(".chat__scroll");
  const scrollB = pane(page, b).locator(".chat__scroll");
  await scrollA.hover();
  await page.mouse.wheel(0, -100000);
  await expect.poll(() => scrollA.evaluate((el) => el.scrollTop)).toBe(0);
  await expect.poll(() => scrollB.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  const beforeB = await scrollB.evaluate((el) => el.scrollTop);
  await box(c).fill("A response only for the release checklist");
  await box(c).press("Enter");
  await expect(
    pane(page, c).getByText("Got it: A response only for the release checklist", { exact: true }),
  ).toBeVisible();
  await expect.poll(() => scrollA.evaluate((el) => el.scrollTop)).toBe(0);
  await expect.poll(() => scrollB.evaluate((el) => el.scrollTop)).toBe(beforeB);
});

test("menu split, sidebar replacement and compact width preserve the other pane's draft", async ({ page }) => {
  const [a, b, c] = await chats();
  await open(page, `#thread=${a}`);
  const box = (id: string) => pane(page, id).getByRole("textbox", { name: /^Escribile a/ });
  await pane(page, a).getByRole("button", { name: "Más", exact: true }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "Renombrar", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Mostrar herramientas" })).toBeVisible();
  await page.keyboard.press("Escape");
  await box(a).fill("Unsent Northwind notes");
  await page.locator(`[data-chat-drag="${b}"] .apx-convrow`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  await box(b).fill("Unsent Acme notes");
  await page.locator(`[data-chat-drag="${c}"] .apx-convrow`).click();
  await expect(pane(page, b)).toHaveCount(0);
  await expect(box(a)).toHaveValue("Unsent Northwind notes");
  await box(c).fill("Unsent release notes");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(box(c)).toBeVisible();
  await expect(pane(page, a)).toBeHidden();
  await expect(page.locator(".chatpane__bar")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("phone-chat.png") });
  await page.setViewportSize({ width: 1560, height: 960 });
  await expect(box(a)).toHaveValue("Unsent Northwind notes");
  await expect(box(c)).toHaveValue("Unsent release notes");
});
