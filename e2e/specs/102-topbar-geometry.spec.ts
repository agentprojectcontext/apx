import { expect, open, rpc, test } from "./kit.ts";

test("search stays centered between unequal sides and notifications precede activity", async ({ page }) => {
  await rpc("setup.finish");
  await open(page);
  await page.locator(".serverswitch__name").evaluate((name) => {
    name.textContent = "a-very-long-server-name.tailnet-of-the-owner.ts.net";
  });
  for (const width of [1836, 1600, 1599, 1536, 1500, 1499, 1440, 1280, 980, 768, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    // The right side folds a frame after a resize, and the middle moves with it.
    await expect(async () => {
      const geometry = await page.locator(".topbar").evaluate((bar) => {
        const search = bar.querySelector(".topbar__search")?.getBoundingClientRect();
        // The history arrows lead the search box: the pair is what sits in the middle.
        const group = bar.querySelector(".topbar__center")?.getBoundingClientRect();
        const right = bar.querySelector(".topbar__right")?.getBoundingClientRect();
        if (!search || !group || !right) throw new Error("Missing topbar controls");
        const sides = (selector: string) =>
          [...(bar.querySelector(selector)?.children ?? [])]
            .map((child) => child.getBoundingClientRect())
            .filter((box) => box.width > 0);
        // Between the last control on the left and the first on the right; a phone keeps it on the window's centre.
        const between =
          innerWidth < 640
            ? innerWidth / 2
            : (Math.max(...sides(".topbar__left").map((b) => b.right)) +
                Math.min(...sides(".topbar__right").map((b) => b.left))) /
              2;
        return {
          center: Math.abs((group.left + group.right) / 2 - between),
          overlap: search.right - right.left,
          overflow: bar.scrollWidth - bar.clientWidth,
          searchOverflow: [...bar.querySelectorAll(".topbar__search svg, .topbar__search .apx-kbd")].some((child) => {
            const rect = child.getBoundingClientRect();
            return rect.width > 0 && (rect.left < search.left || rect.right > search.right);
          }),
        };
      });
      expect(geometry.center, `center ${width}`).toBeLessThanOrEqual(1);
      expect(geometry.overlap, `overlap ${width}`).toBeLessThanOrEqual(0);
      expect(geometry.overflow, `overflow ${width}`).toBeLessThanOrEqual(1);
      expect(geometry.searchOverflow, `search content ${width}`).toBe(false);
    }).toPass({ timeout: 3000 });
  }
  // A long name on the left and a full right side still leave the search its word and shortcut: the right folds first.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator(".topbar")).toHaveAttribute("data-search", "full");
  // With room beside the sides the search shows its words, not just its icon.
  await page.setViewportSize({ width: 1130, height: 900 });
  await expect(page.locator(".topbar__search-label")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.locator(".topbar__search-label")).toBeHidden();
  await expect(page.locator(".topbar__activity > :first-child")).toHaveClass(/attention/);
  await expect(page.locator(".topbar__activity > :nth-child(2)")).toHaveClass(/running/);
});

test("opening the super-agent's card leaves the search as it was", async ({ page }) => {
  await rpc("setup.finish");
  await open(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const bar = page.locator(".topbar");
  await expect(bar).toHaveAttribute("data-search", "full");
  const before = await bar.evaluate((el) => el.style.getPropertyValue("--topbar-search-w"));
  // The card's focus guards land inside the bar's right side: they are not controls it lays out.
  await page.locator(".topbar__agent").click();
  await expect(page.locator(".superagent")).toBeVisible();
  await expect(bar).toHaveAttribute("data-search", "full");
  expect(await bar.evaluate((el) => el.style.getPropertyValue("--topbar-search-w"))).toBe(before);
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
