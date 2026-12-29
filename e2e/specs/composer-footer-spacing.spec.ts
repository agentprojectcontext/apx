import type { Locator } from "@playwright/test";
import { chatPane } from "../split-chats.test-support.ts";
import { expect, open, rpc, test, until } from "./kit.ts";

async function bounds(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error(`Missing visible ${locator}`);
  return rect;
}

test("folder and model stay at the start of the composer, with the context figure at the end", async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1920, height: 900 });
  await rpc("setup.finish");
  await rpc("panel.set_mode", { mode: "advanced" });
  const create = (title: string) =>
    rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent", title });
  const a = await create("Launch review");
  const b = await create("Planning notes");
  await rpc("threads.model", { thread: a.id, model_choice: { model: "custom/qwen-e2e", router: false } });
  await rpc("threads.model", { thread: b.id, model_choice: { router: true } });
  await rpc("threads.send", { thread: a.id, text: "Please fill the context" });
  await until(async () => {
    const { runs } = await rpc<{ runs: Array<{ usage?: { window?: number } }> }>("threads.get", { thread: a.id });
    return runs[0]?.usage?.window === 128_000;
  });
  await open(page, `#thread=${a.id}`);
  const pane = chatPane(page, a.id);
  const footer = pane.locator(".chat__composer-foot");
  const folder = footer.getByRole("button", { name: /^Carpeta:/ });
  const model = footer.getByRole("button", { name: "Modelo de este chat", exact: true });
  const usage = footer.getByRole("button", { name: /^Contexto usado:/ });
  const icon = model.locator(":scope > :first-child");
  await expect(folder).toBeVisible();
  await expect(usage).toHaveText("82k");
  const withinRow = async () => {
    const [f, m, u, row] = await Promise.all([bounds(folder), bounds(model), bounds(usage), bounds(footer)]);
    expect(m.x - (f.x + f.width)).toBeGreaterThanOrEqual(4);
    expect(m.x - (f.x + f.width)).toBeLessThanOrEqual(8);
    expect(Math.abs(m.y - f.y)).toBeLessThan(2);
    expect(Math.abs(m.y - u.y)).toBeLessThan(2);
    expect(row.x + row.width - (u.x + u.width)).toBeLessThan(8);
  };
  await withinRow();
  const composer = pane.locator(".chat__composer");
  const input = composer.locator(".apx-composer");
  const insets = async () => {
    const [chat, box, field, foot] = await Promise.all([
      bounds(pane.locator(".chat")),
      bounds(composer),
      bounds(input),
      bounds(footer),
    ]);
    return {
      left: field.x - box.x,
      right: box.x + box.width - field.x - field.width,
      bottom: chat.y + chat.height - foot.y - foot.height,
      footGap: foot.y - field.y - field.height,
    };
  };
  const wide = await insets();
  expect([wide.left, wide.right]).toEqual([24, 24]);
  expect(wide.bottom).toBeLessThanOrEqual(10);
  expect(wide.footGap).toBeLessThanOrEqual(4);

  await page.locator(`[data-chat-drag="${b.id}"] .apx-convrow`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
  const divider = page.locator(".chatpanes__divider").getByRole("separator");
  const handle = await bounds(divider);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 600, handle.y + handle.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(folder.locator(".folderchip__name")).toBeHidden();
  await withinRow();
  const narrow = await insets();
  expect(narrow.left).toBeGreaterThanOrEqual(10);
  expect(narrow.left).toBeLessThanOrEqual(14);
  expect(narrow.right).toBeCloseTo(narrow.left, 1);
  expect(narrow.bottom).toBeCloseTo(wide.bottom, 1);
  const automatic = chatPane(page, b.id).getByRole("button", { name: "Modelo de este chat", exact: true });
  await expect(automatic).toContainText("Automático");
  const [fixedMark, autoMark] = await Promise.all([bounds(icon), bounds(automatic.locator(":scope > :first-child"))]);
  expect([fixedMark.width, fixedMark.height]).toEqual([autoMark.width, autoMark.height]);
  await page.screenshot({ path: info.outputPath("composer-footer-split.png") });
  await pane.getByRole("button", { name: "Expandir vista dividida" }).press("Enter");
  const restore = pane.getByRole("button", { name: "Mostrar 1 vista oculta" });
  await expect(restore).toBeVisible();
  expect(await insets()).toEqual(wide);
  await page.screenshot({ path: info.outputPath("composer-footer-expanded.png") });
  await restore.click();
  await expect(divider).toBeVisible();
  expect(await insets()).toEqual(narrow);

  await rpc("panel.set_mode", { mode: "simple" });
  try {
    await expect(folder).toHaveCount(0);
    const withoutFolder = async () => {
      const [m, u, row] = await Promise.all([bounds(model), bounds(usage), bounds(footer)]);
      expect(m.x - row.x).toBeGreaterThanOrEqual(4);
      expect(m.x - row.x).toBeLessThan(8);
      expect(row.x + row.width - (u.x + u.width)).toBeLessThan(8);
    };
    await withoutFolder();
    await page.locator(`[data-chat-drag="${a.id}"] .apx-convrow`).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await withoutFolder();
    const phone = await insets();
    expect(phone.left).toBe(10);
    expect(phone.bottom).toBeCloseTo(wide.bottom, 1);
    await page.screenshot({ path: info.outputPath("composer-footer-no-folder.png") });
    await model.press("Enter");
    await expect(page.locator(".mchoice")).toBeVisible();
  } finally {
    await rpc("panel.set_mode", { mode: "advanced" });
  }
});
