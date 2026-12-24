// Every agent in one place: what each is tied to, its card a click away, and a plain list on a phone.
import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { agentCard, cardPage, closeCard } from "../card.ts";
import { expect, test } from "./kit.ts";

test("the page of agents ties each to its project and its channels, and opens its card", async ({ page }, info) => {
  const h = await hatsProject({ port: 0 });
  try {
    await h.apply();
    await h.call("setup.finish", {});
    await h.call("panel.set_mode", { mode: "advanced" });
    const door = await h.call("agents.create", { slug: "olga", name: "Olga" });
    await h.call("channels.set", {
      id: "sales",
      channel: { type: "whatsapp", label: "Sales", enabled: false, agent_id: "superagent", contacts_agent_id: door.id },
    });
    const { hat } = await h.call("hats.save", { name: "Calm", instructions: "Answer calmly." });
    expect(hat.name).toBe("Calm");
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(h.env.core.url);
    await page.getByRole("navigation").getByRole("button", { name: "Agentes", exact: true }).click();
    const map = page.locator(".agentsmap__map");
    const node = (name: string) => map.getByRole("button", { name });
    for (const name of ["Ver a Rosa", "Ver a Olga", "Abrir Sales"]) await expect(node(name)).toBeVisible();
    await expect(node("Ver a Olga")).toContainText("Atiende a la gente");
    await expect(node("Ver a Rosa")).toContainText("Sin sombrero");

    // One in sight lights what it is tied to, and only that.
    await node("Ver a Olga").hover();
    await expect(node("Abrir Sales")).toHaveClass(/is-lit/);
    await expect(node("Ver a Rosa")).toHaveClass(/is-dim/);
    await shot("map-1280");

    // One that serves people starts with that, and takes a hat of the owner's as its personality once they read it.
    await node("Ver a Olga").click();
    const card = agentCard(page);
    await expect(card.getByRole("heading", { level: 3 }).first()).toHaveText("Con la gente");
    await expect(card.getByRole("region", { name: "Sombreros" })).toHaveCount(0);
    await cardPage(page, "Personalidad");
    await card.getByRole("button", { name: "Calm" }).click();
    const words = page.getByRole("dialog");
    await expect(words.getByText("Answer calmly.")).toBeVisible();
    await words.getByRole("button", { name: "Usar para atender" }).click();
    await expect(card.getByRole("button", { name: "Calm" })).toHaveAttribute("aria-pressed", "true");
    await card.getByRole("button", { name: /^Volver a / }).click();
    await expect(card.getByRole("button", { name: /^Personalidad/ })).toContainText("Calm");
    await closeCard(page);

    await node("Abrir Sales").click();
    await expect(page).toHaveURL(/channel=sales/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${h.env.core.url}/#view=agents`);
    await expect(map).toBeHidden();
    const row = page.locator(".agentsmap__list").getByRole("button", { name: /^Olga/ });
    await expect(row).toContainText("Sales");
    await shot("list-390");
    await row.click();
    await expect(card.getByRole("heading", { name: "Olga" })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
