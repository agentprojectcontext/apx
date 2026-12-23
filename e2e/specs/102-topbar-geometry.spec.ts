import { expect, open, rpc, test } from "./kit.ts";

test("the bar never spills, however long the server's name, and the super-agent's controls always stay", async ({
  page,
}) => {
  await rpc("setup.finish");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.locator(".serverswitch__name").evaluate((name) => {
    name.textContent = "a-very-long-server-name.tailnet-of-the-owner.ts.net";
  });
  const foot = await page.locator(".sidebar__foot").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(foot).toBeLessThanOrEqual(1);
  for (const width of [1836, 1600, 1440, 1280, 980, 768, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    // The right side folds a frame after a resize.
    await expect(async () => {
      const bar = await page.locator(".topbar").evaluate((el) => ({
        overflow: el.scrollWidth - el.clientWidth,
        first: Math.min(
          ...[...(el.querySelector(".topbar__right")?.children ?? [])]
            .map((child) => child.getBoundingClientRect())
            .filter((box) => box.width > 0)
            .map((box) => box.left),
        ),
        nav: el.querySelector(".topbar__nav")?.getBoundingClientRect().right ?? 0,
      }));
      expect(bar.overflow, `overflow ${width}`).toBeLessThanOrEqual(1);
      expect(bar.first, `overlap ${width}`).toBeGreaterThanOrEqual(bar.nav);
    }).toPass({ timeout: 3000 });
    await expect(page.locator(".topbar__agent")).toBeVisible();
    await expect(page.locator(".topbar__call")).toBeVisible();
  }
});

test("pending usage has one anonymous preview until the empty report arrives", async ({ page }) => {
  await rpc("setup.finish");
  const usage = Promise.withResolvers<void>();
  await page.route("**/rpc/engines.usage", async (route) => {
    await usage.promise;
    await route.fulfill({ json: { ok: true, result: { checked_at: new Date().toISOString(), engines: [] } } });
  });
  await open(page);
  await page.getByTestId("engine-usage-button").click();
  const loading = page.getByTestId("usage-loading");
  await expect(loading).toBeVisible();
  await expect(loading.getByRole("heading")).toHaveCount(0);
  await expect(loading.locator("section")).toHaveCount(1);
  await expect(loading).not.toContainText("100%");
  usage.resolve();
  await expect(page.getByTestId("engine-usage-summary")).toContainText("No hay engines seleccionados");
  await expect(page.getByTestId("engine-usage-summary").locator(".apx-meter")).toHaveCount(0);
});

test("selected engines missing from the installed catalog still use one anonymous loading preview", async ({
  page,
}) => {
  await rpc("setup.finish");
  for (const engine of ["codex", "opencode", "claude", "antigravity"])
    await rpc("engines.set_usage", { engine, enabled: engine === "codex" || engine === "opencode" });
  await page.route("**/rpc/engines.status", (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: { engines: [{ id: "codex", label: "Codex", installed: true, logged_in: false, default: false }] },
      },
    }),
  );
  const usage = Promise.withResolvers<void>();
  await page.route("**/rpc/engines.usage", async (route) => {
    await usage.promise;
    await route.fulfill({
      json: {
        ok: true,
        result: {
          checked_at: new Date().toISOString(),
          engines: ["codex", "opencode"].map((id) => ({
            id,
            label: id === "codex" ? "Codex" : "OpenCode",
            cli_installed: false,
            available: false,
            status: "unavailable",
            source: "none",
            reason: "cli_not_found",
            windows: [],
          })),
        },
      },
    });
  });
  await open(page);
  await page.getByTestId("engine-usage-button").click();
  const loading = page.getByTestId("usage-loading");
  await expect(loading.locator("section")).toHaveCount(1);
  await expect(loading.getByRole("heading")).toHaveCount(0);
  usage.resolve();
  const summary = page.getByTestId("engine-usage-summary");
  await expect(summary.getByRole("heading", { name: "OpenCode", exact: true })).toBeVisible();
  await expect(summary.locator(".apx-meter")).toHaveCount(0);
});

test("shared blob eyes retain the avatar canvas inside an icon button and chat headers animate", async ({ page }) => {
  await rpc("setup.finish");
  await open(page);
  const eyes = page.locator(".topbar__agent .apx-blob__eyes");
  await expect(eyes).toBeVisible();
  const geometry = await eyes.evaluate((svg) => {
    const button = svg.closest("button");
    if (!button) throw new Error("Missing avatar button");
    const original = button.className;
    const results = ["apx-iconbtn--sm", "apx-iconbtn--md", "apx-iconbtn--lg", "apx-btn"].map((variant) => {
      button.className = `topbar__agent ${variant}`;
      const eye = svg.getBoundingClientRect();
      const body = svg.parentElement?.querySelector("img")?.getBoundingClientRect();
      if (!body) throw new Error("Missing canonical blob body");
      return { width: Math.abs(eye.width - body.width), height: Math.abs(eye.height - body.height) };
    });
    button.className = original;
    return results;
  });
  for (const measurement of geometry) {
    expect(measurement.width).toBeLessThan(1);
    expect(measurement.height).toBeLessThan(1);
  }
  await page.locator(".topbar__agent").click();
  const blob = page.locator(".chat__agentbtn .apx-blob");
  await expect(blob).toHaveClass(/apx-blob--anim/);
  await expect(blob.locator(".apx-blob__bob")).toHaveCSS("animation-name", "apx-blob-float");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(blob.locator(".apx-blob__bob")).toHaveCSS("animation-name", "none");
});
