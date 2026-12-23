// A key the provider answers 401 to: its card says so as it happens, offers the way out, and goes back to active with a
// key that works. The fake model refuses any key that starts with "refused-".
import type { Locator } from "@playwright/test";
import { expect, open, openSettings, rpc, test, until, world } from "./kit.ts";

const providers = [
  { id: "openrouter", label: "OpenRouter", preset: "openrouter" },
  { id: "groq", label: "Groq", preset: "groq" },
];
async function setKey(p: (typeof providers)[number], api_key: string) {
  const { llm } = await world.info();
  await rpc("providers.set", {
    id: p.id,
    provider: { label: p.label, preset: p.preset, transport: "openai-chat", base_url: llm, models: ["fake-1"] },
    api_key,
  });
}
/** One turn answered (or refused) by that provider. */
async function ask(agent: string) {
  const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: agent, title: agent });
  await rpc("threads.send", { thread: chat.id, text: "hello" });
  const state = async () => (await rpc<{ thread: { state: string } }>("threads.get", { thread: chat.id })).thread.state;
  await until(async () => ["failed", "done", "idle"].includes(await state()));
}
/** The card's buttons stay inside its margins. */
const fits = (card: Locator) =>
  card.locator(".pcard__actions").evaluate((el) => {
    const right = el.getBoundingClientRect().right;
    return [...el.children].every((c) => c.getBoundingClientRect().right <= right + 1);
  });

for (const scheme of ["light", "dark"] as const)
  test(`a refused key is told on its card, which offers the way out (${scheme})`, async ({ page }, info) => {
    await rpc("setup.finish", {});
    for (const p of providers) {
      await setKey(p, "refused-key-1111");
      await rpc("agents.create", {
        slug: `${p.id}-${scheme}`,
        name: `${p.label} ${scheme}`,
        role: "Writer",
        model_choice: { model: `${p.id}/fake-1`, router: false },
      });
    }
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await openSettings(page);
    const settings = page.getByRole("dialog", { name: "Configuración" });
    await settings.getByRole("button", { name: "Motores y modelos", exact: true }).click();
    const openrouter = settings.locator(".pcard--openrouter");
    const groq = settings.locator(".pcard").filter({ has: page.getByText("groq", { exact: true }) });
    for (const card of [openrouter, groq]) await expect(card.locator(".apx-badge").first()).toHaveText("Activo");

    // With the cards on screen and nothing reloaded.
    for (const p of providers) await ask(`${p.id}-${scheme}`);
    for (const card of [openrouter, groq])
      await expect(card.locator(".apx-badge").first()).toHaveText("La clave ya no sirve");
    await expect(openrouter.getByRole("button", { name: "Reconectar" })).toBeVisible();
    for (const card of [openrouter, groq]) expect(await fits(card)).toBe(true);
    await openrouter.screenshot({ path: info.outputPath("card-openrouter.png") });
    await groq.screenshot({ path: info.outputPath("card-groq.png") });
    await settings.screenshot({ path: info.outputPath("card-all.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await openrouter.scrollIntoViewIfNeeded();
    for (const card of [openrouter, groq]) expect(await fits(card)).toBe(true);
    await page.screenshot({ path: info.outputPath("card-phone.png") });
    await page.setViewportSize({ width: 1280, height: 800 });

    await groq.getByRole("button", { name: "Cambiar clave" }).click();
    const dialog = page.getByRole("dialog", { name: "Editar Groq" });
    await dialog.getByLabel("Clave de API").fill("fake-new-key-2222");
    await dialog.getByRole("button", { name: "Guardar" }).click();
    await expect(groq.locator(".apx-badge").first()).toHaveText("Activo");
    await ask(`groq-${scheme}`);
    await expect(groq.locator(".apx-badge").first()).toHaveText("Activo");
    await expect(openrouter.locator(".apx-badge").first()).toHaveText("La clave ya no sirve");

    for (const p of providers) {
      await rpc("agents.archive", { agent: `${p.id}-${scheme}` });
      await rpc("providers.set", { id: p.id, provider: null });
    }
  });
