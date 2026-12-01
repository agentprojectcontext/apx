import { expect, type Page } from "@playwright/test";
import { rpc } from "./specs/kit.ts";

export async function createSplitChats() {
  const ids: string[] = [];
  for (const title of ["Northwind planning", "Acme notes", "Release checklist", "Design review"])
    ids.push((await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent", title })).id);
  return ids as [string, string, string, string];
}

export async function dragChat(page: Page, id: string, previewPath?: string) {
  if (previewPath) {
    const source = await page.locator(`[data-chat-drag="${id}"] .apx-convrow`).boundingBox();
    const target = await page.locator(".chatpanes").boundingBox();
    if (!source || !target) throw new Error("The chat row and workspace must be visible before dragging");
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(source.x + source.width / 2 + 20, source.y + source.height / 2, { steps: 3 });
      await page.mouse.move(target.x + target.width * 0.85, target.y + 160, { steps: 5 });
      await expect(page.locator(".chatpanes__drop")).toHaveText("Vista dividida");
      await page.screenshot({ path: previewPath });
    } finally {
      await page.mouse.up();
    }
    return;
  }
  await page.locator(`[data-chat-drag="${id}"] .apx-convrow`).dragTo(page.locator(".chatpanes"), {
    targetPosition: { x: ((await page.locator(".chatpanes").boundingBox())?.width ?? 600) * 0.85, y: 160 },
  });
}

export function chatPane(page: Page, id: string) {
  return page.locator(`[data-chat-pane="${id}"]`);
}
