import { expect, open, openTaskList, rpc, test } from "./kit.ts";

for (const width of [1280, 590, 390]) {
  test(`task properties truncate long values without horizontal scrolling at ${width}px`, async ({ page }) => {
    await rpc("setup.finish", {});
    // Near the 80-character cap, so it overflows the project field at every width, the widest drawer included.
    const name = `Northwind ${"implementation plan ".repeat(3)}review`;
    const { project } = await rpc<{ project: { id: string } }>("projects.create", { name });
    const parent = await rpc<{ id: string }>("tasks.create", {
      title: `Prepare ${"long-parent-title".repeat(10)}`,
      project: project.id,
    });
    const title = `Review narrow task properties ${width}`;
    await rpc("tasks.create", { title, project: project.id, parent: parent.id, kind: "errand" });
    await page.setViewportSize({ width, height: 800 });
    await open(page, `#project=${project.id}&tab=tasks`);
    await openTaskList(page, "errands");
    await page.locator(".tasklist__row").getByText(title, { exact: true }).click();
    const drawer = page.getByRole("complementary", { name: title });
    const body = drawer.locator(".taskpanel__body");
    await drawer.getByText("Detalles", { exact: true }).click();
    // Each column says what it means where it is picked.
    await drawer.getByRole("combobox", { name: "Columna", exact: true }).click();
    await expect(page.getByRole("option", { name: /^Para hacer/ })).toContainText("Decidida: es lo próximo a hacer.");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(drawer).toBeVisible();
    const parentLink = drawer.locator(".taskprops__value > .taskwork__chat");
    await expect(parentLink).toBeVisible();
    await expect(drawer.getByRole("combobox", { name: "Proyecto", exact: true })).toContainText(name.trim());
    await expect.poll(() => body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    for (const value of [
      parentLink.locator(".taskwork__title"),
      drawer.locator(".apx-select__value").filter({ hasText: name.trim() }),
    ]) {
      await expect(value).toHaveCSS("text-overflow", "ellipsis");
      expect(await value.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    }
    await parentLink.click();
    await expect(drawer).toBeHidden();
    await expect(page.locator(".taskpanel__title")).toHaveValue(`Prepare ${"long-parent-title".repeat(10)}`);
  });
}

test("a task's panel shows its scrollbar while the pointer is elsewhere, long enough to grab", async ({ page }) => {
  await rpc("setup.finish", {});
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Northwind scrolling" });
  const title = "Read a long task summary";
  await rpc("tasks.create", {
    title,
    project: project.id,
    description: Array.from({ length: 28 }, (_, i) => `- Verify onboarding step ${i + 1}`).join("\n"),
  });
  await open(page, `#project=${project.id}&tab=tasks`);
  await openTaskList(page, "ideas");
  await page.locator(".tasklist__row").getByText(title, { exact: true }).click();
  const body = page.getByRole("complementary", { name: title }).locator(".taskpanel__body");
  await expect(body).toBeVisible();
  await expect.poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await page.mouse.move(0, 0);
  const thumb = () =>
    body.evaluate((el) => {
      const s = getComputedStyle(el, "::-webkit-scrollbar-thumb");
      return { color: s.backgroundColor, minHeight: s.minHeight };
    });
  await expect.poll(async () => (await thumb()).color).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  expect((await thumb()).minHeight).toBe("40px");
});
