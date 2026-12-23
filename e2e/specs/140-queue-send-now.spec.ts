// Writing while the agent works (DECISIONS.md#d-186): Ctrl/⌘+Enter puts a message in line, above the composer, where
// it is edited, dragged or moved with the keyboard, and removed before its turn; Enter sends it into the chat, and "Send now" stops the step it is on so the
// agent reads it at once. What is in line then runs in its order, each above its answer.
import { expect, open, rpc, test } from "./kit.ts";

test("messages in line are edited, moved and removed, and Send now has the agent read one at once", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await rpc("setup.finish", {});
  const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "scout", title: "Cola" });
  await open(page, `#thread=${chat.id}`);
  const box = page.getByRole("textbox", { name: /Escribile/ });
  await box.fill("work for a long while");
  await page.keyboard.press("Enter");
  await expect(page.locator(".turn__tools")).toContainText("Trabajando · paso 1");
  // While it works the composer says how to leave a message in line.
  await expect(page.locator(".chat__composer-hint.is-queue")).toHaveText(/\+Enter para dejarlo en cola/);

  for (const words of ["first in line", "second in line", "third in line"]) {
    await box.fill(words);
    await page.keyboard.press("ControlOrMeta+Enter");
  }
  const line = page.getByRole("region", { name: "En cola para cuando Scout termine" });
  await expect(line.locator(".queue__count")).toHaveText("3");
  const queued = line.locator(".queue__row");
  await expect(queued).toHaveCount(3);
  // Nothing in line shows in the chat itself.
  await expect(page.locator(".transcript .apx-msg", { hasText: "first in line" })).toHaveCount(0);
  const row = (text: string) => queued.filter({ hasText: text });

  // Second goes first with the keyboard, third is dragged above first, then taken out; first is edited.
  await row("second in line").getByRole("button", { name: "Mover" }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(queued.first()).toContainText("second in line");
  const grip = row("third in line").getByRole("button", { name: "Mover" });
  const handle = await grip.boundingBox();
  if (!handle) throw new Error("No handle");
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - handle.height * 1.4, { steps: 6 });
  await page.mouse.up();
  await expect(queued.nth(1)).toContainText("third in line");
  await expect(queued.nth(2)).toContainText("first in line");
  await row("third in line").getByRole("button", { name: "Quitar" }).click();
  await expect(queued).toHaveCount(2);
  await row("first in line").getByRole("button", { name: "Editar" }).click();
  const edit = line.getByRole("textbox", { name: "Editar" });
  await edit.fill("first, edited");
  await line.getByRole("button", { name: "Guardar" }).click();
  await expect(queued.last()).toContainText("first, edited");

  // Sent with Enter and taken back before the agent reads it.
  await box.fill("scratch that");
  await page.keyboard.press("Enter");
  const scratched = page.locator(".apx-msg", { hasText: "scratch that" });
  await scratched.getByRole("button", { name: "Quitar" }).click();
  await expect(scratched).toHaveCount(0);

  // Sent with Enter: it waits for the turn to finish, with "Send now" in sight.
  await box.fill("use metric units");
  await page.keyboard.press("Enter");
  const sent = page.locator(".apx-msg", { hasText: "use metric units" });
  const now = sent.getByRole("button", { name: "Enviar ahora" });
  await expect(now).toBeVisible();
  await expect(sent.getByText("En espera")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("queue-desktop.png") });
  await page.setViewportSize({ width: 375, height: 760 });
  await expect(queued.first().getByRole("button", { name: "Enviar", exact: true })).toBeVisible();
  await expect(now).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("queue-mobile.png") });
  await page.setViewportSize({ width: 1280, height: 800 });

  // The step would sleep for 25 s: Send now stops it and the agent answers within the test's time.
  await now.click();
  await expect(page.locator(".transcript").getByText("Got it: use metric units")).toBeVisible({ timeout: 10_000 });
  await expect(now).toBeHidden();
  // Taken: two ticks and "Ahora" take the place of the button.
  await expect(sent.getByText("Ahora")).toBeVisible();
  await expect(page.locator(".transcript").getByText("Got it: first, edited")).toBeVisible({ timeout: 15_000 });
  await expect(line).toHaveCount(0);

  const order = await page
    .locator(".apx-msg")
    .evaluateAll((els) => els.map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim()));
  const at = (text: string) => order.findIndex((t) => t.includes(text));
  expect(at("Got it: use metric units")).toBeGreaterThan(at("use metric units"));
  expect(at("second in line")).toBeGreaterThan(at("Got it: use metric units"));
  expect(at("Got it: second in line")).toBeGreaterThan(at("second in line"));
  expect(at("first, edited")).toBeGreaterThan(at("Got it: second in line"));
  expect(at("Got it: first, edited")).toBeGreaterThan(at("first, edited"));
  expect(at("third in line")).toBe(-1);
  expect(at("scratch that")).toBe(-1);
});

for (const width of [1280, 390]) {
  test(`a long queue preview stays compact and attachments align (${width}px)`, async ({ page }) => {
    await rpc("setup.finish", {});
    const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "scout", title: "Preview" });
    await page.setViewportSize({ width, height: 800 });
    await open(page, `#thread=${chat.id}`);
    const box = page.getByRole("textbox", { name: /Escribile/ });
    await box.fill("work for a long while");
    await page.keyboard.press("Enter");
    await expect(page.locator(".turn__tools")).toContainText("Trabajando · paso 1");
    const draft = `${"This is a long note with an attachment. ".repeat(34)}End of the note.`;
    await box.fill(draft);
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "report.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Example report"),
      });
    await expect(page.locator(".attchip:not(.is-loading):not(.is-error)")).toContainText("report.txt");
    await box.press("ControlOrMeta+Enter");
    const row = page.locator(".queue__row");
    const message = row.locator(".queue__text");
    await expect(row.locator(".queue__files")).toHaveText("1");
    await message.hover();
    const hint = page.locator(".apx-tooltip[data-open]");
    await expect(hint).toContainText("This is a long note");
    const bounds = await hint.boundingBox();
    expect(bounds).not.toBeNull();
    if (bounds) {
      expect(bounds.width).toBeLessThanOrEqual(340);
      expect(bounds.height).toBeLessThanOrEqual(72);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
    const clip = await row.locator(".queue__files svg").boundingBox();
    const line = await message.boundingBox();
    expect(clip).not.toBeNull();
    expect(line).not.toBeNull();
    if (clip && line) expect(Math.abs(clip.y + clip.height / 2 - (line.y + line.height / 2))).toBeLessThan(1);
    await page.screenshot({ path: test.info().outputPath(`queue-preview-${width}.png`) });
    await row.getByRole("button", { name: "Editar" }).click();
    await expect(row.getByRole("textbox", { name: "Editar" })).toHaveValue(draft);
  });
}

for (const width of [1280, 375]) {
  test(`a focused queue hint leaves the next drag handle usable (${width}px)`, async ({ page }) => {
    await rpc("setup.finish", {});
    const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "scout", title: "Drag" });
    await open(page, `#thread=${chat.id}`);
    await page.setViewportSize({ width, height: 800 });
    const box = page.getByRole("textbox", { name: /Escribile/ });
    await box.fill("work for a long while");
    await page.keyboard.press("Enter");
    await expect(page.locator(".turn__tools")).toContainText("Trabajando · paso 1");
    for (const text of ["first queued", "second queued", "third queued"]) {
      await box.fill(text);
      await page.keyboard.press("ControlOrMeta+Enter");
    }
    const rows = page.locator(".queue__row");
    await expect(rows).toHaveCount(3);
    await rows.nth(1).getByRole("button", { name: "Mover" }).focus();
    await expect(page.locator(".apx-tooltip[data-open]")).toHaveText("Arrastrá para ordenar, o usá ↑ y ↓");
    await page.screenshot({ path: test.info().outputPath(`queue-hint-${width}.png`) });
    const handle = await rows.nth(2).getByRole("button", { name: "Mover" }).boundingBox();
    if (!handle) throw new Error("No handle");
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await expect(rows.nth(2)).toHaveClass(/is-held/);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - handle.height * 1.4, {
      steps: 6,
    });
    await page.mouse.up();
    await expect(rows.nth(1)).toContainText("third queued");
    await expect(rows.nth(2)).toContainText("second queued");
  });
}

const dispatchTest = test.extend({
  expectedConsoleErrors: [
    {
      path: "/rpc/runs.dispatch_queued",
      text: "Failed to load resource: the server responded with a status of 409 (Conflict)",
    },
  ],
});

dispatchTest(
  "the queue bolt moves immediately, withstands a late acknowledgment, and can be retried after failure",
  async ({ page }) => {
    await rpc("setup.finish", {});
    const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "scout", title: "Dispatch" });
    await open(page, `#thread=${chat.id}`);
    const box = page.getByRole("textbox", { name: /Escribile/ });
    await box.fill("work for a long while");
    await box.press("Enter");
    await expect(page.locator(".turn__tools")).toContainText("Trabajando · paso 1");
    for (const words of ["Queue alpha", "Queue bravo", "Queue charlie"]) {
      await box.fill(words);
      await box.press("ControlOrMeta+Enter");
    }
    const queue = page.getByRole("region", { name: "En cola para cuando Scout termine" });
    await expect(queue.locator(".queue__row")).toHaveCount(3);
    const bolt = (text: string) =>
      queue.locator(".queue__row", { hasText: text }).getByRole("button", { name: "Enviar", exact: true });
    const bubble = (text: string) =>
      page.locator(".transcript .apx-msg", { hasText: text }).filter({ has: page.getByText(text, { exact: true }) });
    const sendNow = (text: string) => bubble(text).getByRole("button", { name: "Enviar ahora", exact: true });
    const sendFirst = Promise.withResolvers<void>();
    const lateAck = Promise.withResolvers<void>();
    let calls = 0;
    await page.route("**/rpc/runs.dispatch_queued", async (route) => {
      const call = ++calls;
      if (call === 2) {
        await route.fulfill({ status: 409, json: { ok: false, error: { code: "conflict", message: "Try again" } } });
        return;
      }
      if (call === 1) await sendFirst.promise;
      const response = await route.fetch();
      if (call === 1) await lateAck.promise;
      await route.fulfill({ response });
    });
    try {
      await bolt("Queue bravo").click();
      await expect(bubble("Queue bravo")).toHaveCount(1);
      await expect(sendNow("Queue bravo")).toBeDisabled();
      await expect(bolt("Queue bravo")).toHaveCount(0);
      await bolt("Queue alpha").click();
      await expect(bolt("Queue alpha")).toBeVisible();
      await expect(bubble("Queue alpha")).toHaveCount(0);
      await expect(bolt("Queue charlie")).toBeVisible();
      await expect(page.locator(".turn__tools")).toContainText("Trabajando · paso 1");
      sendFirst.resolve();
      await expect(sendNow("Queue bravo")).toBeEnabled();
      await bolt("Queue alpha").click();
      await expect(sendNow("Queue alpha")).toBeEnabled();
      await page.screenshot({ path: test.info().outputPath("queue-dispatch-desktop.png") });
      await page.setViewportSize({ width: 390, height: 800 });
      await expect(sendNow("Queue bravo")).toBeVisible();
      await expect(bolt("Queue charlie")).toBeVisible();
      await page.screenshot({ path: test.info().outputPath("queue-dispatch-mobile.png") });
      const row = page.locator(".transcript__row").filter({ has: page.getByText("Queue alpha", { exact: true }) });
      await row.evaluate((node) => node.setAttribute("data-dispatch-probe", "same"));
      await sendNow("Queue bravo").click();
      await expect(page.locator(".transcript").getByText("Got it: Queue bravo")).toBeVisible();
      const response = page.waitForResponse("**/rpc/runs.dispatch_queued");
      lateAck.resolve();
      await response;
      await expect(bubble("Queue bravo")).toHaveCount(1);
      await expect(sendNow("Queue bravo")).toHaveCount(0);
      await expect(page.locator(".transcript").getByText("Got it: Queue alpha")).toBeVisible();
      await expect(row).toHaveAttribute("data-dispatch-probe", "same");
      await expect(page.locator(".transcript").getByText("Got it: Queue charlie")).toBeVisible();
    } finally {
      sendFirst.resolve();
      lateAck.resolve();
    }
  },
);
