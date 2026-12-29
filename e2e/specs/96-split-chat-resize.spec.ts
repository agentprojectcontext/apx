import { chatPane, createSplitChats, dragChat } from "../split-chats.test-support.ts";
import { expect, open, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});

test("split dividers resize neighboring chats with the mouse and keyboard without losing drafts", async ({ page }) => {
  const [a, b, c] = await createSplitChats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const draft = chatPane(page, a).getByRole("textbox", { name: /^Escribile a/ });
  await draft.fill("Keep this draft while resizing");
  await dragChat(page, b);
  const dividers = page.locator(".chatpanes").getByRole("separator", { name: "Cambiar el tamaño de las ventanas" });
  await expect(dividers).toHaveCount(1);
  const width = (id: string) => chatPane(page, id).evaluate((el) => el.getBoundingClientRect().width);
  const twoA = await width(a);
  const divider = await dividers.first().boundingBox();
  if (!divider) throw new Error("The split divider must be visible before dragging");
  const x = divider.x + divider.width / 2;
  const y = divider.y + divider.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => width(a)).toBeGreaterThan(twoA + 80);
  await expect(draft).toHaveValue("Keep this draft while resizing");
  await page.screenshot({ path: test.info().outputPath("desktop-split-resized.png") });

  await dragChat(page, c);
  await expect(dividers).toHaveCount(2);
  // The last window starts at its minimum width: even out the first pair, then give the last one room.
  await dividers.nth(0).dblclick();
  await expect.poll(async () => Math.abs((await width(a)) - (await width(b)))).toBeLessThan(1);
  const [beforeA, beforeB, beforeC] = await Promise.all([width(a), width(b), width(c)]);
  await dividers.nth(1).press("ArrowLeft");
  await expect.poll(() => width(b)).toBeLessThan(beforeB - 10);
  await expect.poll(() => width(c)).toBeGreaterThan(beforeC + 10);
  expect(Math.abs((await width(a)) - beforeA)).toBeLessThan(1);
  await dividers.nth(1).dblclick();
  await expect.poll(async () => Math.abs((await width(b)) - (await width(c)))).toBeLessThan(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chatPane(page, c)).toBeVisible();
  await expect(dividers).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("phone-split-active.png") });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(draft).toHaveValue("Keep this draft while resizing");
});

test("with three panes a drop replaces only its target, without duplicating an already open chat", async ({ page }) => {
  const [a, b, c, d] = await createSplitChats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await dragChat(page, b);
  await dragChat(page, c);
  const box = (id: string) => chatPane(page, id).getByRole("textbox", { name: /^Escribile a/ });
  await box(a).fill("Keep planning");
  await box(b).fill("Keep this draft after replacement");
  await box(c).fill("Keep the release checklist");
  const drop = (from: string, to: string) => dragChat(page, from, { to, zone: "center" });
  await drop(d, b);
  await expect(page.locator("[data-chat-pane]")).toHaveCount(3);
  await expect(chatPane(page, b)).toHaveCount(0);
  await expect(chatPane(page, d)).toHaveClass(/is-active/);
  await expect(box(a)).toHaveValue("Keep planning");
  await expect(box(c)).toHaveValue("Keep the release checklist");
  // An open chat dropped on another window's middle trades places with it.
  await drop(a, d);
  await expect(chatPane(page, a)).toHaveCount(1);
  await expect(chatPane(page, a)).toHaveClass(/is-active/);
  await expect(chatPane(page, d)).toBeVisible();
  await drop(b, d);
  await expect(box(b)).toHaveValue("Keep this draft after replacement");
});

test("windows meet at one 1px line, and the active one's outline lies on it", async ({ page }) => {
  const [a, b, c] = await createSplitChats();
  await open(page, `#thread=${a}`);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await dragChat(page, b);
  await dragChat(page, c, { to: b, zone: "bottom" });
  const box = async (id: string) => {
    const r = await chatPane(page, id).boundingBox();
    if (!r) throw new Error("Every window must be visible");
    return r;
  };
  const [left, top, bottom] = await Promise.all([box(a), box(b), box(c)]);
  expect(top.x - (left.x + left.width)).toBe(1);
  expect(bottom.y - (top.y + top.height)).toBe(1);
  // The grip stays out of sight until the pointer is on the line.
  const line = page.locator(".chatpanes__divider.is-row");
  const grip = () => line.evaluate((el) => getComputedStyle(el, "::after").opacity);
  const outline = page.locator(".chatpanes__active");
  for (const [id, r] of [
    [a, left],
    [b, top],
    [c, bottom],
  ] as const) {
    await chatPane(page, id)
      .getByRole("textbox", { name: /^Escribile a/ })
      .click();
    await expect(outline).toHaveCSS("border-top-width", "1px");
    await expect.poll(async () => (await outline.boundingBox())?.y).toBeLessThanOrEqual(r.y);
    const drawn = await outline.boundingBox();
    // Its left edge is the line it shares with the window (or the list) on that side.
    expect(drawn?.x).toBe(r.x - 1);
    if (id !== a) continue;
    expect((drawn?.x ?? 0) + (drawn?.width ?? 0)).toBe(top.x);
  }
  await page.mouse.move(8, 60);
  await expect.poll(grip).toBe("0");
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((mode) => {
      for (const el of document.querySelectorAll("[data-apx-mode]")) el.setAttribute("data-apx-mode", mode);
    }, scheme);
    for (const [name, id] of [
      ["left", a],
      ["top", b],
      ["bottom", c],
    ] as const) {
      await chatPane(page, id)
        .getByRole("textbox", { name: /^Escribile a/ })
        .click();
      await page.screenshot({ path: test.info().outputPath(`borders-${scheme}-${name}.png`) });
    }
  }
  const at = await line.boundingBox();
  if (!at) throw new Error("The line between windows must be visible");
  await page.mouse.move(at.x + 3, at.y + at.height / 4);
  await expect.poll(grip).toBe("1");
  await page.screenshot({ path: test.info().outputPath("borders-hover.png") });
});
