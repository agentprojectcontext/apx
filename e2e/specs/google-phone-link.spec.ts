import { expect, open, test } from "./kit.ts";

for (const [language, width, approve] of [
  ["en", 1280, true],
  ["es", 390, false],
] as const) {
  test(`phone review link only navigates until an explicit decision (${language})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((language) => localStorage.setItem("apx.prefs", JSON.stringify({ language })), language);
    const id = "b".repeat(64);
    const phrase = "atlas eco gato sol ABCD";
    const request = { id, phrase, code: "402917", approved: false, until: Date.UTC(2099, 0, 1) };
    const decisions: unknown[] = [];
    await page.route("**/rpc/devices.link_state", (route) =>
      route.fulfill({
        json: {
          ok: true,
          result: {
            origin: "https://apx.example.com",
            signed_in: true,
            until: request.until,
            requests: decisions.length ? [] : [request],
          },
        },
      }),
    );
    await page.route("**/rpc/devices.link_decide", (route) => {
      decisions.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, result: { ok: true } } });
    });
    await page.goto(`/#phone-link=${id}`);
    await expect(page.getByText(phrase, { exact: true })).toBeVisible();
    await expect(page.getByText(request.code, { exact: true })).toBeVisible();
    expect(decisions).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("phone-request-review.png") });
    await page.getByRole("button", { name: approve ? "Phrases match, approve" : "Rechazar", exact: true }).click();
    await expect.poll(() => decisions).toEqual([{ id, approve }]);
    await expect(page.getByText(phrase, { exact: true })).toHaveCount(0);
    await page.goto(`/#phone-link=${id}`);
    await expect(
      page.getByText(language === "en" ? /This request is unavailable/ : /Solicitud no disponible/),
    ).toBeVisible();
    expect(decisions).toEqual([{ id, approve }]);
  });
}

test("with Google pairing off, Devices offers the usual way and never names Google", async ({ page }) => {
  await open(page);
  const state = page.waitForResponse("**/rpc/devices.link_state");
  await page.keyboard.press("ControlOrMeta+k");
  await page
    .getByRole("combobox", { name: "Buscar" })
    .or(page.getByRole("textbox", { name: "Buscar" }))
    .fill("dispositivos");
  await page.getByRole("option", { name: /Dispositivos/ }).click();
  expect((await (await state).json()).result).toMatchObject({ origin: null, signed_in: false });
  await expect(page.getByRole("button", { name: "Vincular un dispositivo" })).toBeVisible();
  await expect(page.getByText("Vincular Android con Google")).toHaveCount(0);
});
