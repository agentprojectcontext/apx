import { expect, open, test } from "./kit.ts";

test("the smile opens one row of reactions; change and remove a vote without sending a message", async ({ page }) => {
  await open(page);
  const box = page.getByRole("textbox", { name: /^Escribile a/ });
  await box.fill("Reaction choices");
  await box.press("Enter");
  const answer = page.locator(".turn").filter({ hasText: "Got it: Reaction choices" });
  const smile = answer.getByRole("button", { name: "Reaccionar a la respuesta" });
  await expect(smile.locator("svg")).toBeAttached();
  await smile.click();
  const choices = page.getByRole("dialog", { name: "Reaccionar a la respuesta" });
  const buttons = choices.getByRole("button");
  await expect(buttons).toHaveCount(14);
  const strip = choices.locator(".answer-emojis");
  await expect(strip).toHaveAttribute("data-right", "");
  // Wait for the anchored popup to settle before pressing on an actual emoji.
  await choices.getByRole("button", { name: "🤔" }).hover();
  const start = await strip.boundingBox();
  if (!start) throw new Error("Missing strip");
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 18, { steps: 8 });
  await page.mouse.up();
  await expect(strip).toHaveAttribute("data-left", "");
  await expect(choices.getByRole("button", { name: "😢" })).toBeInViewport();
  await page.mouse.wheel(0, -320);
  await expect(strip).not.toHaveAttribute("data-left", "");
  const rows = await buttons.evaluateAll((items) => new Set(items.map((i) => i.getBoundingClientRect().top)).size);
  expect(rows).toBe(1);
  await choices.getByRole("button", { name: "👍" }).click();
  await expect(answer.getByRole("button", { name: "Tu reacción: 👍" })).toBeVisible();
  const bubble = answer.locator(".apx-msg__bubble");
  await expect(bubble.locator(".apx-msg__reactions")).toHaveCSS("left", "6px");
  await expect(bubble.locator(".apx-msg__reactions")).toHaveCSS("bottom", "-12px");
  await answer.getByRole("button", { name: "Tu reacción: 👍" }).click();
  await expect(choices.getByRole("button", { name: "Quitar reacción: 👍", pressed: true })).toBeVisible();
  await choices.getByRole("button", { name: "🔥" }).click();
  await expect(answer.getByRole("button", { name: "Tu reacción: 🔥" })).toBeVisible();
  await answer.locator("p").first().hover();
  const quick = answer.getByRole("button", { name: "Reacción rápida" });
  await expect(quick).toHaveCSS("opacity", "1");
  const offset = await quick.evaluate((el) => {
    const button = el.getBoundingClientRect();
    const icon = el.querySelector("svg")?.getBoundingClientRect();
    if (!icon) throw new Error("Missing smile");
    return Math.hypot(
      icon.x + icon.width / 2 - button.x - button.width / 2,
      icon.y + icon.height / 2 - button.y - button.height / 2,
    );
  });
  expect(offset).toBeLessThan(0.5);
  await quick.click();
  await expect(buttons.first()).toHaveAttribute("aria-label", "Quitar reacción: 🔥");
  await expect(buttons.nth(1)).toHaveAttribute("aria-label", "👍");
  await choices.getByRole("button", { name: "Quitar reacción: 🔥" }).click();
  await expect(answer.locator(".apx-msg__reactions")).toHaveCount(0);
});

test("the menu and the speaker can stop each other's reading while the voice is loading", async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  let requests = 0;
  await page.route("**/rpc/services.list", async (route) => {
    if (route.request().postDataJSON().kind !== "speech") return route.continue();
    await route.fulfill({ json: { ok: true, result: { services: [{ enabled: true }] } } });
  });
  await page.route("**/rpc/media.speak", async (route) => {
    requests++;
    await gate.promise;
    await route.fulfill({ json: { ok: true, result: { media: { id: "med_canceled" } } } });
  });
  try {
    await open(page);
    const box = page.getByRole("textbox", { name: /^Escribile a/ });
    await box.fill("Read back");
    await box.press("Enter");
    const answer = page.locator(".turn").filter({ hasText: "Got it: Read back" });
    const text = answer.locator("p").first();
    const menu = page.getByRole("dialog", { name: "Reaccionar a la respuesta" });
    const read = { name: "Leer en voz alta" };
    const stop = { name: "Dejar de leer" };
    await text.click({ button: "right" });
    await menu.getByRole("button", read).click();
    await expect(answer.getByRole("button", stop)).toBeAttached();
    await answer.hover();
    await answer.getByRole("button", stop).click();
    await answer.getByRole("button", read).click();
    await text.click({ button: "right" });
    await menu.getByRole("button", stop).click();
    await expect(answer.getByRole("button", read)).toBeAttached();
    await expect.poll(() => requests).toBe(2);
  } finally {
    gate.resolve();
  }
});

test("right-click combines reactions and copy without covering the link menu", async ({ page }) => {
  await open(page);
  const box = page.getByRole("textbox", { name: /^Escribile a/ });
  await box.fill("Right click [example](https://example.com)");
  await box.press("Enter");
  const answer = page.locator(".turn").filter({ hasText: "Got it: Right click" });
  const text = answer.locator("p").first();
  await expect(answer.getByRole("button", { name: "Reaccionar a la respuesta" })).toBeAttached();
  const choices = page.getByRole("dialog", { name: "Reaccionar a la respuesta" });
  await text.click({ button: "right", position: { x: 10, y: 10 } });
  await expect(choices).toBeVisible();
  const rect = await choices.boundingBox();
  const words = await text.boundingBox();
  expect(Math.abs((rect?.x ?? 0) + (rect?.width ?? 0) / 2 - (words?.x ?? 0) - 10)).toBeLessThan(3);
  await page.keyboard.press("Escape");
  await expect(choices).toBeHidden();
  const nativeMenu = (el: Element) =>
    el.dispatchEvent(new MouseEvent("contextmenu", { cancelable: true, bubbles: true }));
  await text.click({ button: "right", position: { x: 10, y: 10 } });
  const copy = choices.getByRole("button", { name: "Copiar respuesta", exact: true });
  await expect(copy).toBeVisible();
  await expect(copy).toHaveCSS("color", await choices.evaluate((el) => getComputedStyle(el).color));
  await text.locator("a").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Copiar link" })).toBeVisible();
  await expect(choices).toBeHidden();
  await page.keyboard.press("Escape");
  await text.evaluate((el) => window.getSelection()?.selectAllChildren(el));
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (s: string) => {
          document.body.dataset.copied = s;
        },
      },
    }),
  );
  expect(await text.evaluate(nativeMenu)).toBe(false);
  await choices.getByRole("button", { name: "Copiar selección" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "Got it: Right click example");
  await text.click({ button: "right", position: { x: 10, y: 10 } });
  await choices.getByRole("button", { name: "Copiar respuesta", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "Got it: Right click example");
  await text.click({ button: "right" });
  await choices.getByRole("button", { name: "Copiar respuesta como Markdown" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-copied",
    "Got it: Right click [example](https://example.com)",
  );
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await text.click({ button: "right" });
  await expect(choices).toBeVisible();
  await expect(choices.getByRole("button", { name: "Leer en voz alta" })).toBeVisible();
  await expect(choices.getByRole("button").last()).toHaveText("Bifurcar en un chat nuevo");
  await choices.getByRole("button", { name: "Adjuntar mensaje como contexto" }).click();
  await expect(page.locator(".ctxrefs__chip")).toContainText("Right click example");
  await page.locator(".ctxrefs__remove").click();
  await expect(page.locator(".ctxrefs__chip")).toHaveCount(0);
  await text.click({ button: "right" });
  await page.locator(".transcript").first().dispatchEvent("scroll");
  await expect(choices).toBeVisible();
  await text.dispatchEvent("scroll");
  await expect(choices).toBeHidden();
  await text.click({ button: "right" });
  await choices.getByRole("button", { name: "❤️" }).click();
  await expect(answer.getByRole("button", { name: "Tu reacción: ❤️" })).toBeVisible();
});
