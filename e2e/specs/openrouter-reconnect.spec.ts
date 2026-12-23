// OpenRouter with a key already kept: the owner signs in again from its card, and the old key stays until a new one
// lands. The approval page is a fake; the new key arrives as the core would save it.
import { expect, open, openSettings, rpc, test } from "./kit.ts";

type Provider = { id: string; key_hint?: string; key_set: boolean };
const setKey = (api_key: string) =>
  rpc("providers.set", {
    id: "openrouter",
    provider: {
      label: "OpenRouter",
      preset: "openrouter",
      transport: "openai-chat",
      base_url: "http://127.0.0.1:9/v1",
      models: ["acme/model-1"],
    },
    api_key,
  });
const kept = async () =>
  (await rpc<{ providers: Provider[] }>("providers.list")).providers.find((p) => p.id === "openrouter")?.key_hint;

for (const scheme of ["light", "dark"] as const)
  test(`a kept key can be replaced by signing in again (${scheme})`, async ({ page, context }, info) => {
    await rpc("setup.finish", {});
    await setKey("fake-old-key-1111");
    await context.route("https://openrouter.ai/**", (route) => route.fulfill({ body: "Approve APX" }));
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await openSettings(page);
    const settings = page.getByRole("dialog", { name: "Configuración" });
    await settings.getByRole("button", { name: "Motores y modelos", exact: true }).click();
    const card = settings.locator(".pcard--openrouter");
    await expect(card).toContainText("****1111");
    await card.screenshot({ path: info.outputPath("card.png") });

    const popup = page.waitForEvent("popup");
    await card.getByRole("button", { name: "Reconectar" }).click();
    await expect(await popup).toHaveURL(/^https:\/\/openrouter\.ai\/auth/);
    await expect(card).toContainText("Conectando…");
    // Read again more than once: the key already kept is not the answer it waits for.
    for (let i = 0; i < 2; i++) await page.waitForResponse("**/rpc/providers.list");
    await expect(card).toContainText("Conectando…");
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth), "the buttons fit the card").toBe(true);
    await card.screenshot({ path: info.outputPath("waiting.png") });
    expect(await kept()).toBe("1111");

    await setKey("fake-new-key-2222");
    await expect(card).toContainText("****2222");
    await expect(card).toContainText("Activo");
    await expect(card.getByRole("button", { name: "Reconectar" })).toBeEnabled();
    await rpc("providers.set", { id: "openrouter", provider: null });
  });
