import type { Page } from "@playwright/test";
import { createSplitChats as chats, dragChat, chatPane as pane } from "../split-chats.test-support.ts";
import { expect, open, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});

/** A chat can be in the page and still have no size: its header and its words are measured, not looked up. */
const drawn = (page: Page, id: string) =>
  pane(page, id).evaluate((el) =>
    [".chat__header", ".chat__scroll"].every((part) => {
      const box = el.querySelector(part)?.getBoundingClientRect();
      return Boolean(box && box.width > 100 && box.height > 20);
    }),
  );

test("both chats are drawn again after going to another screen and coming back", async ({ page }) => {
  const [a, b] = await chats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1890, height: 1043 });
  await page.locator(`[data-chat-drag="${b}"] .apx-convrow`).waitFor();
  await dragChat(page, b);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
  // The list marks both open chats: the active one, and the other more softly.
  const row = (id: string) => page.locator(`[data-chat-drag="${id}"] .apx-convrow`);
  const active = (await row(b).getAttribute("aria-current")) ? b : a;
  await expect(row(active)).toHaveClass(/is-selected/);
  await expect(row(active === a ? b : a)).toHaveClass(/is-beside/);
  await expect(page.locator(".apx-convrow.is-beside")).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/open-rows.png` });
  for (const id of [a, b]) {
    const box = pane(page, id).getByRole("textbox", { name: /^Escribile a/ });
    await box.fill("Still here when I come back");
    await box.press("Enter");
    await page
      .getByRole("button", { name: /^Tareas/ })
      .first()
      .click();
    await expect(page.locator("[data-chat-pane]")).toHaveCount(0);
    await page
      .getByRole("button", { name: /^Inbox/ })
      .first()
      .click();
    await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
    for (const window of [a, b]) await expect.poll(() => drawn(page, window)).toBe(true);
    await expect(pane(page, id).locator(".transcript")).toContainText("Got it: Still here when I come back");
  }
  // What left a chat blank: as a query container its contents wait for a measure Chromium can skip.
  for (const id of [a, b])
    expect(
      await pane(page, id)
        .locator(".chat")
        .evaluate((el) => getComputedStyle(el).containerType),
    ).toBe("normal");
});
