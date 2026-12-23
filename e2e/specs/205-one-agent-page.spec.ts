import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

test("a project with one agent shows it and its hats, takes a new one, and the chat's + puts them on", async ({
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
    await page.goto(`${h.env.core.url}/#project=${h.project}&tab=team`);
    await expect(page.getByRole("heading", { name: "Rosa" })).toBeVisible();
    const hats = page.getByRole("region", { name: "Sombreros" });
    await expect(hats.getByRole("listitem")).toHaveCount(2);
    await expect(hats.getByText("Era Writer")).toBeVisible();
    // Nothing of a team is left here.
    for (const name of ["Importar", "Agente", "Agentes"])
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Agente", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nuevo chat" })).toHaveCount(1);
    await expect(page.getByText("Áreas y roles")).toHaveCount(0);
    await shot("page-1280");

    await hats.getByRole("button", { name: "Sumar uno" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Nombre").fill("Precios");
    await dialog.getByLabel("Para qué sirve").fill("Cuida costos y presupuestos.");
    await dialog.getByLabel("Cómo trabajar con él puesto").fill("Mirá los costos antes de contestar.");
    await shot("new-1280");
    await dialog.getByRole("button", { name: "Sumar sombrero" }).click();
    await expect(hats.getByRole("listitem")).toHaveCount(3);
    await expect(hats.getByText("Cuida costos y presupuestos.")).toBeVisible();
    // It is a hat, not a second agent.
    expect(h.store.agents.list().filter((a) => a.project_id === h.project)).toHaveLength(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Rosa" })).toBeVisible();
    await shot("page-390");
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
    await page.getByRole("button", { name: "Opciones de Rosa" }).click();
    await page.getByRole("menuitem", { name: /Volver atrás/ }).click();
    await page.getByRole("button", { name: "Traer de vuelta a los agentes" }).click();
    await expect(page.getByRole("button", { name: "Importar" })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
