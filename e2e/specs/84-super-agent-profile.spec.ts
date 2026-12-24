// The super-agent's profile lives in its card: the Profile row opens it there, a switch applies at
// once, and Settings has no super-agent section of its own.
import { agentCard, cardPage, closeCard } from "../card.ts";
import { expect, open, openSettings, rpc, test } from "./kit.ts";

type Listed = { active: { id: string | null }; routines: Array<{ origin?: string }> };

test.beforeAll(async () => {
  await rpc("setup.finish");
  await rpc("profiles.set", { id: null, values: {} });
});

test.afterAll(async () => {
  await rpc("profiles.set", { id: null, values: {} });
});

test("the Profile row of the super-agent's card opens its profile, and a switch applies there", async ({ page }) => {
  await open(page);
  await page
    .getByRole("main")
    .getByRole("button", { name: /^Ver a / })
    .first()
    .click();
  const editor = agentCard(page);
  const row = editor.getByRole("button", { name: /^Perfil/ });
  await expect(row).toContainText("Ninguno");
  await cardPage(page, "Perfil");
  await expect(editor.getByRole("radio", { name: /Ninguno/ })).toBeChecked();
  await expect(editor.getByRole("button", { name: "Instalar perfil" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Abrir en Configuración" })).toHaveCount(0);

  await editor.getByRole("radio", { name: /Coach de foco/ }).click();
  await expect(editor.getByRole("radio", { name: /Coach de foco/ })).toBeChecked();
  await expect(editor.getByText("Una cosa para hoy", { exact: true }).last()).toBeVisible();
  await expect.poll(async () => (await rpc<Listed>("profiles.list")).active.id).toBe("focus");
  // Applied without Save, and Escape goes back to the card, which follows.
  await expect(editor.getByRole("button", { name: "Guardar", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Coach de foco");
  await closeCard(page);

  // Settings has no super-agent section; Interruptions sits with the general settings.
  await openSettings(page);
  const config = page.getByRole("dialog", { name: "Configuración" });
  await expect(config.getByRole("button", { name: "Super-agente", exact: true })).toHaveCount(0);
  await expect(
    config.locator(".config__group", { hasText: "General" }).getByRole("button", { name: "Interrupciones" }),
  ).toBeVisible();
});

test("an agent that is not the super-agent has no profile page", async ({ page }) => {
  await rpc("agents.create", { slug: "northwind-clerk", name: "Northwind clerk", role: "Clerk" });
  await open(page, "#project=~default&tab=team");
  await page.locator(".teamcanvas__node", { hasText: "Northwind clerk" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Editar" }).click();
  const editor = agentCard(page);
  await expect(editor.getByRole("heading", { name: "Northwind clerk" })).toBeVisible();
  await expect(editor.getByRole("button", { name: /^Perfil/ })).toHaveCount(0);
});
