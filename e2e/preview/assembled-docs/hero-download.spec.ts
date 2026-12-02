import { expect, test } from "./site.fixture.ts";

for (const lang of ["en", "es"]) {
  test(`the ${lang} download menu stays in front of the preview`, async ({ page, assembledOrigin }, testInfo) => {
    const phone = testInfo.project.name === "phone";
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1265, height: 1050 });
    await page.goto(`${assembledOrigin}${lang === "es" ? "/es/" : "/"}`);
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole("button", { name: lang === "es" ? "Rechazar" : "Decline", exact: true }).click();

    const hero = page.locator(".hero");
    const trigger = hero.getByRole("button", { name: lang === "es" ? "Otros sistemas" : "Other systems" });
    if (phone) await trigger.tap();
    else await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");

    const menu = hero.getByRole("menu");
    const items = menu.getByRole("menuitem");
    await expect(items).toHaveCount(7);
    const last = items.last();
    const stageTop = await page.locator(".stage__shot").evaluate((el) => el.getBoundingClientRect().top);
    const tailBottom = await last.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(tailBottom).toBeGreaterThan(stageTop);

    for (const item of await items.all()) {
      await item.scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          item.evaluate((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [0.1, 0.5, 0.9].every((part) =>
              el.contains(document.elementFromPoint(x + width * part, y + height / 2)),
            );
          }),
        )
        .toBe(true);
    }
    const path = testInfo.outputPath(`download-menu-${lang}.png`);
    await page.screenshot({ path });
    await testInfo.attach("Download menu above the preview", { path, contentType: "image/png" });

    await last.focus();
    await page.keyboard.press("ArrowUp");
    await expect(menu.getByRole("menuitem", { name: /Android/ })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(menu).toBeHidden();

    if (phone) await trigger.tap();
    else await trigger.click();
    const releases = await last.evaluate((el) => (el as HTMLAnchorElement).href);
    await page.route(
      (url) => url.href === releases,
      (route) => route.fulfill({ status: 200, body: "Releases" }),
    );
    await Promise.all([page.waitForURL(releases), phone ? last.tap() : last.click()]);
  });
}
