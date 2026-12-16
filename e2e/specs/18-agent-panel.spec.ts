// The agent a chat is with opens beside it from its face or name: its block with the prompt and, for the super-agent,
// its profile and what it knows about the owner (Account), which the agents read too.
import type { Agent } from "../../packages/protocol/src/domain.ts";
import { expect, open, rpc, test } from "./kit.ts";

// Done with the setup wizard: this spec must not depend on an earlier one having finished it.
test.beforeAll(async () => {
  await rpc("setup.finish");
});

test("a renamed super-agent shows only its configured name without changing its identity", async ({ page }) => {
  const { agents } = await rpc<{ agents: Agent[] }>("agents.list");
  const original = agents.find((agent) => agent.kind === "secretary");
  if (!original) throw new Error("The sandbox has no super-agent");
  const home = await rpc<{ thread: { agent_ids: string[] } }>("threads.get", { thread: "home" });
  try {
    await open(page);
    await page
      .getByRole("main")
      .getByRole("button", { name: `Ver a ${original.name}`, exact: true })
      .click();
    const block = page.locator(".teamdetail.is-panel");
    await block.getByRole("button", { name: "Editar agente", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Editar super-agente" });
    await editor.getByLabel("Nombre", { exact: true }).fill("Acme assistant");
    await editor.getByRole("button", { name: "Guardar y cerrar" }).click();
    await expect(editor).toBeHidden();
    await expect(block.locator(".teamdetail__names")).toHaveText("Acme assistant");
    await expect(block.locator(".teamdetail__role")).toHaveText(original.role);

    await page.reload();
    await page.getByRole("main").getByRole("button", { name: "Ver a Acme assistant", exact: true }).click();
    await expect(block.locator(".teamdetail__names")).toHaveText("Acme assistant");
    const { agent } = await rpc<{ agent: Agent }>("agents.get", { agent: original.id });
    expect(agent).toMatchObject({ id: original.id, kind: original.kind, name: "Acme assistant" });
    expect(agent.slug).toBe(original.slug);
    const reloaded = await rpc<{ thread: { agent_ids: string[] } }>("threads.get", { thread: "home" });
    expect(reloaded.thread.agent_ids).toEqual(home.thread.agent_ids);

    await open(page, "#project=~default&tab=team");
    await page.locator(".teamcanvas__node", { hasText: "Acme assistant" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Ver detalle", exact: true }).click();
    await expect(page.locator(".teamdetail__names")).toHaveText("Acme assistant");
  } finally {
    await rpc("agents.update", { agent: original.id, name: original.name });
  }
});

test("the super-agent's face opens its block beside the chat; its prompt and profile are one click away", async ({
  page,
}) => {
  await rpc("owner.set", { about: "Runs a bakery in Northwind.", timezone: "America/Argentina/Buenos_Aires" });
  await open(page);
  const main = page.getByRole("main");
  await main
    .getByRole("button", { name: /^Ver a / })
    .first()
    .click();
  const block = page.locator(".teamdetail.is-panel");
  await expect(block).toBeVisible();
  await expect(block.getByRole("button", { name: /Perfil: Ninguno/ })).toBeVisible();
  await block.getByRole("tab", { name: "Prompt" }).click();

  await block.getByRole("button", { name: "Editar prompt" }).click();
  // The super-agent's own editor: what it is, no role, area or description, and its prompt adds to its role.
  const editor = page.getByRole("dialog", { name: "Editar super-agente" });
  await editor.getByRole("button", { name: "Identidad" }).click();
  await expect(editor.getByText(/El agente principal de APX/)).toBeVisible();
  await expect(editor.getByLabel("Nombre")).toBeVisible();
  await expect(editor.getByLabel("Rol")).toHaveCount(0);
  await expect(editor.getByLabel("Área")).toHaveCount(0);
  await expect(editor.getByLabel("Descripción")).toHaveCount(0);
  await editor.getByRole("button", { name: "Prompt" }).click();
  await editor.getByRole("textbox", { name: "Instrucciones extra" }).fill("Sign every message with a lemon.");
  await editor.getByRole("button", { name: "Guardar y cerrar" }).click();
  await expect(block.getByText("Sign every message with a lemon.")).toBeVisible();

  await block.getByRole("button", { name: /Lo que sabe de vos/ }).click();
  const config = page.getByRole("dialog", { name: "Configuración" });
  await expect(config.getByRole("textbox", { name: "Sobre vos" })).toHaveValue("Runs a bakery in Northwind.");
  await expect(config.getByRole("combobox", { name: "Zona horaria" })).toHaveText(/Buenos Aires/);
});
