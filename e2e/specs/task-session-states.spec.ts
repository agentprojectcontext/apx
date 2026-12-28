import { expect, open, rpc, test } from "./kit.ts";

test("a task reports a detail-load failure instead of inventing an empty session, then retries", async ({ page }) => {
  await rpc("setup.finish", {});
  const task = await rpc<{ id: string }>("tasks.create", {
    title: "Retry task details",
    description: "Keep the working summary",
  });
  await page.route("**/rpc/tasks.get", (route) =>
    route.fulfill({ json: { ok: false, error: { code: "unavailable", message: "Temporary detail failure" } } }),
  );
  await open(page, `#view=tasks&task=${task.id}`);
  const drawer = page.getByRole("complementary", { name: "Retry task details" });
  await expect(drawer.getByRole("alert").locator("p")).toHaveText(
    "No se pudieron cargar las sesiones y el resultado de la tarea.",
  );
  // Nothing it could not read is told as if it were so.
  await expect(drawer.getByRole("region", { name: "Sesiones", exact: true })).toHaveCount(0);
  await page.unroute("**/rpc/tasks.get");
  await drawer.getByRole("button", { name: "Reintentar", exact: true }).click();
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await expect(drawer.getByText("Keep the working summary", { exact: true })).toBeVisible();
  // Read, an entry nobody has worked has no sessions to show.
  await expect(drawer.getByRole("region", { name: "Sesiones", exact: true })).toHaveCount(0);
});

test("a failed summary save keeps the draft until a successful retry", async ({ page }) => {
  await rpc("setup.finish", {});
  const task = await rpc<{ id: string }>("tasks.create", {
    title: "Retry working summary",
    description: "Saved summary",
  });
  await open(page, `#view=tasks&task=${task.id}`);
  const drawer = page.getByRole("complementary", { name: "Retry working summary" });
  await page.route("**/rpc/tasks.update", (route) =>
    route.fulfill({ json: { ok: false, error: { code: "unavailable", message: "Temporary save failure" } } }),
  );
  await drawer.getByRole("button", { name: "Editar la descripción" }).click();
  const editor = drawer.getByRole("textbox", { name: "Resumen de trabajo", exact: true });
  await editor.fill("The unsaved working summary");
  await drawer.locator(".taskpanel__body > .taskpanel__status").click({ position: { x: 2, y: 2 } });
  await expect(drawer.getByRole("alert")).toHaveText(
    "No se guardó el resumen. Tu borrador sigue acá; intentá de nuevo.",
  );
  await expect(editor).toHaveValue("The unsaved working summary");
  await expect(editor).toBeEnabled();
  expect((await rpc<{ task: { description: string } }>("tasks.get", { task: task.id })).task.description).toBe(
    "Saved summary",
  );
  await page.unroute("**/rpc/tasks.update");
  await editor.focus();
  await drawer.locator(".taskpanel__body > .taskpanel__status").click({ position: { x: 2, y: 2 } });
  await expect(editor).toHaveCount(0);
  await expect(drawer.getByText("The unsaved working summary", { exact: true })).toBeVisible();
  expect((await rpc<{ task: { description: string } }>("tasks.get", { task: task.id })).task.description).toBe(
    "The unsaved working summary",
  );
});

for (const width of [1280, 390]) {
  test(`contact updates stay distinct and inert at ${width}px`, async ({ page }, info) => {
    await rpc("setup.finish", {});
    const title = `Contact update layout ${width}`;
    const task = await rpc<{ id: string }>("tasks.create", { title, description: "Existing owner notes" });
    await page.route("**/rpc/tasks.get", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        json: {
          ...body,
          result: {
            ...body.result,
            contact_updates: [
              {
                at: "2026-10-18T10:00:00Z",
                summary: "Revised quote",
                when: "Tuesday afternoon",
                details: "Include delivery. @owner <script>inert</script>",
              },
            ],
          },
        },
      });
    });
    await page.setViewportSize({ width, height: 900 });
    await open(page, `#view=tasks&task=${task.id}`);
    const drawer = page.getByRole("complementary", { name: title });
    const updates = drawer.getByRole("region", { name: "Actualizaciones del contacto" });
    await expect(updates).toBeVisible();
    await expect(
      updates.getByText("Revised quote\nTuesday afternoon\nInclude delivery. @owner <script>inert</script>", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(updates.getByRole("link")).toHaveCount(0);
    await expect(drawer.getByRole("region", { name: "Lo que pediste" })).toHaveCount(0);
    await expect(drawer.getByText("Existing owner notes", { exact: true })).toBeVisible();
    await rpc("tasks.update", { task: task.id, description: "Refreshed owner notes" });
    await expect(drawer.getByText("Refreshed owner notes", { exact: true })).toBeVisible();
    await expect(updates).toHaveCount(1);
    await page.reload();
    await expect(drawer.getByText("Refreshed owner notes", { exact: true })).toBeVisible();
    await expect(updates).toHaveCount(1);
    await expect
      .poll(() => drawer.locator(".taskpanel__body").evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);
    await page.screenshot({ path: info.outputPath(`contact-updates-${width}.png`), fullPage: true });
  });

  test(`the saved original remains readable when its source cannot open at ${width}px`, async ({ page }, info) => {
    await rpc("setup.finish", {});
    const original = "Keep the original catalog request, without adding a launch target.";
    const source = await rpc<{ id: string }>("threads.create", {
      kind: "loose",
      title: "Original catalog request",
      agent_id: "superagent",
    });
    const sent = await rpc<{ message: { id: string } }>("threads.send", { thread: source.id, text: original });
    const title = `Original request state ${width}`;
    const task = await rpc<{ id: string }>("tasks.create", {
      title,
      description: "An independent working summary",
      source_message: sent.message.id,
    });
    await page.setViewportSize({ width, height: 900 });
    await open(page, `#view=tasks&task=${task.id}`);
    const drawer = page.getByRole("complementary", { name: title });
    await page.route("**/rpc/threads.part", (route) =>
      route.fulfill({ json: { ok: false, error: { code: "not_found", message: "Original message unavailable" } } }),
    );
    await drawer.getByRole("button", { name: "Abrir mensaje original" }).click();
    await expect(drawer.getByRole("alert")).toHaveText(
      "No se pudo abrir el mensaje original. El pedido guardado sigue acá.",
    );
    await expect(drawer.getByText(original, { exact: true })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Abrir mensaje original" })).toBeEnabled();
    expect(
      (await rpc<{ task: { asked: { text: string }[] } }>("tasks.get", { task: task.id })).task.asked[0]?.text,
    ).toBe(original);
    await expect
      .poll(() => drawer.locator(".taskpanel__body").evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);
    await page.screenshot({ path: info.outputPath(`task-source-state-${width}.png`), fullPage: true });
    await page.unroute("**/rpc/threads.part");
    await drawer.getByRole("button", { name: "Abrir mensaje original" }).click();
    await expect(page).toHaveURL(new RegExp(`thread=${source.id}`));
    await expect(page.getByText(original, { exact: true })).toBeVisible();
  });
}
