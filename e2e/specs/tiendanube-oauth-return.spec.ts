import { expect, test } from "./kit.ts";

for (const [language, title, action] of [
  ["es", "Autorizaste el acceso a Tiendanube", "Abrir APX"],
  ["en", "You authorized access to Tiendanube", "Open APX"],
] as const) {
  for (const width of [1280, 390]) {
    test(`Tiendanube authorization returns to APX (${language}, ${width}px)`, async ({ page }, info) => {
      const rpc: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/rpc/")) rpc.push(request.url());
      });
      await page.setViewportSize({ width, height: 820 });
      await page.addInitScript((language) => {
        localStorage.setItem("apx.prefs", JSON.stringify({ language }));
      }, language);
      await page.goto("/oauth/tiendanube");
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.locator(".apx-signal--connected img")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      expect(rpc).toEqual([]);
      await page.screenshot({ path: info.outputPath("tiendanube-return.png"), animations: "disabled" });
      await page.getByRole("button", { name: action }).click();
      await expect(page).toHaveURL((url) => url.pathname === "/");
    });
  }
}

test("unexpected OAuth data is removed, not displayed, exchanged or used as a redirect", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(`${request.url()} ${request.headers().referer ?? ""}`));
  await page.addInitScript(() => localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" })));
  const res = await page.goto(
    "/oauth/tiendanube?code=fixture-private&state=fixture-state&next=https://example.com&about&lang=en#fixture-token",
  );
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res?.headers()["cache-control"]).toBe("no-store");
  await expect(page).toHaveURL((url) => url.pathname === "/oauth/tiendanube" && !url.search && !url.hash);
  await expect(page.locator(".apx-signal--broken")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByRole("main")).not.toContainText(/fixture-private|fixture-state|fixture-token|example\.com/);
  expect(requests.slice(1).some((url) => /fixture-|\/rpc\/|example\.com/.test(url))).toBe(false);
});
