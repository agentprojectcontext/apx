import { chatPane, createSplitChats, dragChat } from "../split-chats.test-support.ts";
import { expect, open, rpc, test } from "./kit.ts";

test("an archived chat says so in its own window, and Unarchive there brings its composer back", async ({ page }) => {
  await rpc("setup.finish");
  const [a, b] = await createSplitChats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await dragChat(page, b);
  const [left, right] = [chatPane(page, a), chatPane(page, b)];
  const composer = right.getByRole("textbox", { name: /^Escribile a/ });
  await expect(composer).toBeVisible();

  await rpc("threads.update", { thread: b, archived: true });
  const notice = right.getByText("Este chat está archivado. Desarchivalo para seguir.");
  await expect(notice).toBeVisible();
  await expect(composer).toHaveCount(0);
  // The window beside it goes on as it was.
  await expect(left.getByRole("textbox", { name: /^Escribile a/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("archived-split.png") });

  await right.getByRole("button", { name: "Desarchivar" }).click();
  await expect(composer).toBeVisible();
  await expect(notice).toHaveCount(0);
});
