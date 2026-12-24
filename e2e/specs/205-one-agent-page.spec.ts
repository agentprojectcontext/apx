import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { agentCard } from "../card.ts";
import { expect, test } from "./kit.ts";

test("a project with one agent has it in sight with its hats, takes new ones, and the chat's + puts them on", async ({
  page,
}, info) => {
  const h = await hatsProject({ port: 0 });
  try {
    await h.apply();
    await h.call("setup.finish", {});
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    // Its agent has no tab: it floats over the project, and a link to the tab opens its card.
    await page.goto(`${h.env.core.url}/#project=${h.project}&tab=overview`);
    await expect(page.getByRole("tab", { name: /^Agente/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Nuevo chat" })).toHaveCount(1);
    await page.locator(".projagent").click();
    const card = agentCard(page);
    await expect(card.getByRole("heading", { name: "Rosa" })).toBeVisible();
    await expect(card.getByText("Trabaja en", { exact: false }).first()).toBeVisible();
    const hats = card.getByRole("region", { name: "Sombreros" });
    await expect(hats.getByRole("button", { name: /^Ver / })).toHaveCount(2);
    // It has no prompt of its own to write and cannot be deleted without its project.
    await card.locator(".acard__more > summary").click();
    for (const name of ["Prompt", "Borrar agente"]) await expect(card.getByText(name, { exact: true })).toHaveCount(0);
    await shot("card-1280");
    // The page beside the card goes to one column: its cards are never squeezed into strips.
    const stat = await page.locator(".overview__stat").first().boundingBox();
    expect(stat?.width ?? 0).toBeGreaterThan(110);

    // Its text from before hats still counts until the owner makes a hat of it.
    const own = () => h.store.agents.get(h.lead)?.prompt ?? "";
    const before = own();
    expect(before.trim()).not.toBe("");
    await card.getByRole("button", { name: "Leerlas" }).click();
    await expect(card.getByRole("textbox", { name: "Instrucciones propias" })).toHaveValue(before);
    await card.getByRole("button", { name: "Pasarlas a un sombrero" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Pasar a un sombrero" }).click();
    await expect(hats.getByRole("button", { name: /^Ver / })).toHaveCount(3);
    await expect(card.getByRole("button", { name: "Leerlas" })).toHaveCount(0);
    expect(own()).toBe("");
    expect(h.store.agents.mine().map((a) => a.prompt.trim())).toEqual([before.trim()]);

    // One more, written on the page of hats, is on offer here too.
    await page.goto(`${h.env.core.url}/#view=hats`);
    await page.getByRole("button", { name: "Nuevo sombrero" }).click();
    await page.getByLabel("Nombre", { exact: true }).fill("Precios");
    await page.getByLabel("Para qué sirve").fill("Cuida costos y presupuestos.");
    await page.getByLabel("Cómo trabaja").fill("Mirá los costos antes de contestar.");
    await shot("new-1280");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Precios" })).toBeVisible();
    // It is a hat, not a second agent.
    expect(h.store.agents.list().filter((a) => a.project_id === h.project)).toHaveLength(1);

    // The project goes from the ones chosen for it to every one of the owner's, and back.
    await page.goto(`${h.env.core.url}/#project=${h.project}&tab=team`);
    await expect(card).toBeVisible();
    await hats.getByRole("button", { name: "Elegir" }).click();
    const pick = page.getByRole("dialog");
    await pick.getByText("Todos los míos").click();
    await pick.getByRole("button", { name: "Guardar" }).click();
    await expect(hats.getByRole("button", { name: "Ver Precios" })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card.getByRole("heading", { name: "Rosa" })).toBeVisible();
    await shot("card-390");
    await page.setViewportSize({ width: 1280, height: 800 });

    // In a chat that exists it goes on at once, with nothing sent.
    const chat = await h.chat();
    await page.goto(`${h.env.core.url}/#thread=${chat}`);
    const plus = page.locator(".composer__plus");
    await plus.click();
    await page.getByRole("menuitem", { name: "Sombrero" }).hover();
    await expect(page.getByRole("menuitem", { name: /Precios/ })).toBeVisible();
    await shot("plus-1280");
    await page.getByRole("menuitem", { name: /Precios/ }).click();
    await expect(page.getByRole("button", { name: "Sombrero de este chat: Precios" })).toBeVisible();
    expect(h.store.messages.list(chat)).toHaveLength(0);

    // The super-agent wears none: it offers who does.
    await page.goto(`${h.env.core.url}/#thread=${await h.chat(h.project, "superagent")}`);
    await expect(page.getByRole("button", { name: /^Sombrero de/ })).toHaveCount(0);
    await plus.click();
    await page.getByRole("menuitem", { name: "Sombrero" }).hover();
    await expect(page.getByRole("menuitem", { name: /Rosa/ })).toBeVisible();
    await shot("plus-super-1280");
    await page.getByRole("menuitem", { name: /Rosa/ }).click();
    // A chat not made yet names it in the message.
    await expect(page.getByRole("textbox", { name: "Escribile a Rosa" })).toBeVisible();
    await plus.click();
    await page.getByRole("menuitem", { name: "Sombrero" }).hover();
    await page.getByRole("menuitem", { name: /Precios/ }).click();
    await expect(page.getByRole("textbox", { name: "Escribile a Rosa" })).toHaveValue("@Precios ");

    await page.goto(`${h.env.core.url}/#project=${h.project}&tab=team`);
    await card.locator(".acard__more > summary").click();
    await card.getByRole("button", { name: /^Traer de vuelta a los agentes/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Traer de vuelta a los agentes" }).click();
    // The team is back in its tab, and the card of the one agent goes.
    await expect(page.getByRole("button", { name: "Importar" })).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page).toHaveURL(/tab=team/);
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
