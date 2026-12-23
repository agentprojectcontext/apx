// A long memory: only the list scrolls; the search box and "Add note" stay in view, the search box at its height.
import { expect, open, rpc, test } from "./kit.ts";

test("a project's memory with many notes scrolls its list only; search and Add note stay in view", async ({ page }) => {
  await rpc("setup.finish", {});
  for (let i = 1; i <= 40; i++)
    await rpc("memory.add", { text: `Northwind note ${i}: a decision worth keeping for later.`, scope: "global" });

  await page.setViewportSize({ width: 1100, height: 600 });
  await open(page, "#project=~default&tab=memory");
  const search = page.locator(".memory .apx-field");
  const add = page.getByRole("button", { name: "Agregar nota" });
  await expect(search).toBeInViewport();
  await expect(add).toBeInViewport();
  const height = (await search.boundingBox())?.height ?? 0;
  expect(height).toBeGreaterThanOrEqual(28);

  const list = page.locator(".memory__list");
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const last = list.getByText("Northwind note 1:", { exact: false });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(search).toBeInViewport();
  await expect(add).toBeInViewport();
  expect((await search.boundingBox())?.height).toBe(height);
});

test("notes agents saved about the owner are plain notes: nothing to confirm, on screen or in the tray", async ({
  page,
}) => {
  await rpc("setup.finish", {});
  const note = (id: string, text: string, by: "agent" | "owner", day: string) => ({
    id,
    scope: "global",
    text,
    source: by,
    ...(by === "agent" ? { author_agent: "superagent" } : {}),
    pending: false,
    tainted: by === "agent",
    created_at: `2026-11-${day}T10:00:00.000Z`,
    updated_at: `2026-11-${day}T10:00:00.000Z`,
  });
  await page.route("**/rpc/memory.list", async (route) => {
    if (route.request().postDataJSON()?.scope !== "global") return route.fallback();
    await route.fulfill({
      json: {
        ok: true,
        result: {
          memories: [
            note("mem_own", "Northwind invoices go out on the first Monday.", "owner", "20"),
            note("mem_a", "The owner prefers short answers in the morning.", "agent", "12"),
            note("mem_b", "The owner signs emails with their first name.", "agent", "05"),
          ],
        },
      },
    });
  });

  await open(page, "#project=~default&tab=memory");
  const rows = page.locator(".memory__row");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("invoices");
  const asks = page.locator(".memory").getByText(/confirmar/i);
  await expect(asks).toHaveCount(0);
  // Desktop shows the list and the open note together; a phone, one and then the other.
  for (const mode of ["light", "dark"] as const) {
    await page.evaluate((m) => localStorage.setItem("apx.mode", m), mode);
    await page.reload();
    await expect(page.locator(`[data-apx-mode="${mode}"]`).first()).toBeVisible();
    for (const [device, width, height] of [
      ["desktop", 1280, 800],
      ["phone", 390, 844],
    ] as const) {
      const shot = (what: string) =>
        page.screenshot({ path: test.info().outputPath(`memory-${what}-${device}-${mode}.png`) });
      await page.setViewportSize({ width, height });
      await expect(rows).toHaveCount(3);
      await rows.first().scrollIntoViewIfNeeded();
      await shot("list");
      await rows.nth(1).click();
      await expect(page.getByRole("button", { name: "Editar nota" })).toBeVisible();
      await expect(page.getByRole("button", { name: /confirmar/i })).toHaveCount(0);
      await shot("note");
      await page.locator(".memory").getByRole("button", { name: "Cerrar" }).click();
    }
  }
});
