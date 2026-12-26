// The agent a chat is with opens its card beside it from its face or name, and what it knows about the owner (Account),
// which the agents read too, is a click away.
import type { Agent } from "../../packages/protocol/src/domain.ts";
import { agentCard, cardPage, saveCard } from "../card.ts";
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
    const card = agentCard(page);
    await cardPage(page, "Nombre");
    await card.getByLabel("Nombre", { exact: true }).fill("Acme assistant");
    await saveCard(page);

    await page.reload();
    await page.getByRole("main").getByRole("button", { name: "Ver a Acme assistant", exact: true }).click();
    await expect(card.locator(".acard__head h2")).toHaveText("Acme assistant");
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

test("the super-agent's face opens its card beside the chat: who it is, its personality and what it knows", async ({
  page,
}) => {
  await rpc("owner.set", { about: "Runs a bakery in Northwind.", timezone: "America/Argentina/Buenos_Aires" });
  const { agents } = await rpc<{ agents: Agent[] }>("agents.list");
  const secretary = agents.find((agent) => agent.kind === "secretary")?.id ?? "";
  await open(page);
  const main = page.getByRole("main");
  await main
    .getByRole("button", { name: /^Ver a / })
    .first()
    .click();
  const card = agentCard(page);
  await expect(card.getByText("Está en todos tus proyectos")).toBeVisible();
  // There is no prompt to write, no role and no team: how it works is APX's, plus a personality.
  for (const name of ["Prompt", "Instrucciones propias", "Rol y equipo", "Borrar agente"])
    await expect(card.getByText(name, { exact: true })).toHaveCount(0);
  await cardPage(page, "Personalidad");
  await card.getByLabel("Personalidad", { exact: true }).fill("Signs every message with a lemon.");
  // Folded with changes it keeps them, and the card says so.
  await card.getByRole("button", { name: /^Personalidad/ }).click();
  await expect(card.getByText("Cambios sin guardar")).toBeVisible();
  await expect(card.getByRole("button", { name: /^Personalidad/ })).toContainText("lemon");
  await saveCard(page);
  await expect
    .poll(async () => (await rpc<{ agent: Agent }>("agents.get", { agent: secretary })).agent.personality)
    .toBe("Signs every message with a lemon.");
  await rpc("agents.update", { agent: secretary, personality: "" });

  await main
    .getByRole("button", { name: /^Ver a / })
    .first()
    .click();
  await card.getByRole("button", { name: /^Lo que sabe de vos/ }).click();
  const config = page.getByRole("dialog", { name: "Configuración" });
  await expect(config.getByRole("textbox", { name: "Sobre vos" })).toHaveValue("Runs a bakery in Northwind.");
  await expect(config.getByRole("combobox", { name: "Zona horaria" })).toHaveText(/Buenos Aires/);
});
