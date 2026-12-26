// Every agent in one place: all of them in sight, what each is tied to, its card a click away, a search and a list.
import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { agentCard, cardPage, closeCard } from "../card.ts";
import { expect, menuRow, test } from "./kit.ts";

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
    await (await menuRow(page, "Agentes")).click();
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

    // One that serves people starts with that, and its personality may start from a hat of the owner's.
    await node("Ver a Olga").click();
    const card = agentCard(page);
    await expect(card.getByRole("heading", { level: 3 }).first()).toHaveText("Con la gente");
    await expect(card.getByRole("region", { name: "Sombreros" })).toHaveCount(0);
    await cardPage(page, "Personalidad");
    await card.getByRole("button", { name: "De un sombrero" }).click();
    await page.getByRole("menuitem", { name: "Calm" }).click();
    await expect(card.getByRole("textbox", { name: "Personalidad" })).toHaveValue("Answer calmly.");
    await shot("personality-1280");
    const words = await card.getByRole("textbox", { name: "Personalidad" }).boundingBox();
    const use = await card.getByRole("button", { name: "Usar con la gente" }).boundingBox();
    expect(use?.y ?? 0).toBeGreaterThan((words?.y ?? 0) + (words?.height ?? 0));
    // It is read there first: people are answered with it only once the owner says so.
    expect((await h.call("channels.guide", { agent: door.id })).text).toBe("");
    await card.getByRole("button", { name: "Usar con la gente" }).click();
    await expect.poll(async () => (await h.call("channels.guide", { agent: door.id })).text).toBe("Answer calmly.");
    await card.getByRole("button", { name: /^Personalidad/ }).click();
    await expect(card.getByRole("button", { name: /^Personalidad/ })).toContainText("Answer calmly.");
    await closeCard(page);

    await node("Abrir Sales").click();
    await expect(page).toHaveURL(/channel=sales/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${h.env.core.url}/#view=agents`);
    await expect(map).toBeHidden();
    const row = page.locator(".agentsmap__list").getByRole("button", { name: /^Olga/ });
    await expect(row).toContainText("Sales");
    await expect(page.getByRole("radiogroup", { name: "Cómo verlos" })).toBeHidden();
    await shot("list-390");
    await row.click();
    await expect(card.getByRole("heading", { name: "Olga" })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});

test("a full office shows whole, finds anyone by typing, and reads as a list", async ({ page }, info) => {
  const h = await hatsProject({ port: 0 });
  try {
    const team = (n: number, name: string) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [
          `${name.toLowerCase()}-${i}`,
          `---\nname: ${name} ${i}\nrole: Helper\n---\nHelp.\n`,
        ]),
      );
    const sizes = [12, 9, 6, 4, 3, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    for (const [i, n] of sizes.entries()) await h.register(`Office ${i}`, team(n, `Desk${i}`));
    await h.call("agents.create", { slug: "olga", name: "Olga" });
    await h.call("channels.set", {
      id: "sales",
      channel: { type: "whatsapp", label: "Sales", enabled: false, agent_id: "superagent" },
    });
    await h.call("setup.finish", {});
    await h.call("panel.set_mode", { mode: "advanced" });
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.addInitScript(() => {
      if (location.protocol === "http:" && !localStorage.getItem("apx.prefs"))
        localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1600, height: 940 });
    await page.goto(`${h.env.core.url}/#view=agents`);
    const map = page.locator(".agentsmap__map");
    const nodes = map.locator(".agentsmap__node");
    // The projects, the agents and the account; every one inside the window without scrolling.
    await expect.poll(() => nodes.count()).toBeGreaterThan(60);
    const whole = () =>
      map.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return [...el.querySelectorAll(".agentsmap__node")].every((n) => {
          const r = n.getBoundingClientRect();
          return r.left >= box.left && r.top >= box.top && r.right <= box.right && r.bottom <= box.bottom;
        });
      });
    await expect.poll(whole).toBe(true);
    await shot("office-1600");
    await page.setViewportSize({ width: 1180, height: 760 });
    await expect.poll(whole).toBe(true);
    await shot("office-1180");
    await page.setViewportSize({ width: 1600, height: 940 });

    // Closer keeps what was in the middle; the fit button brings everything back.
    await page.getByRole("button", { name: "Acercar" }).click();
    await page.getByRole("button", { name: "Acercar" }).click();
    await expect.poll(whole).toBe(false);
    await shot("office-near");
    await page.getByRole("button", { name: "Ver todo" }).click();
    await expect.poll(whole).toBe(true);

    // A project beside an open card gets smaller, and nobody changes place.
    const order = () =>
      nodes.evaluateAll((all) => all.map((n) => `${n.getAttribute("aria-label")} ${n.getAttribute("style")}`));
    const before = await order();
    await map.getByRole("button", { name: "Ver a Desk0 5", exact: true }).click();
    await expect(agentCard(page).getByRole("heading", { name: "Desk0 5" })).toBeVisible();
    await expect.poll(whole).toBe(true);
    expect(await order()).toEqual(before);
    // Its own is marked and the rest stay clear, to pick the next one.
    await page.getByRole("searchbox", { name: "Buscar un agente" }).hover();
    await expect(map.locator(".is-dim")).toHaveCount(0);
    await expect(map.getByRole("button", { name: "Abrir el proyecto Office 0" })).toHaveClass(/is-lit/);
    await shot("office-card");
    await closeCard(page);

    const search = page.getByRole("searchbox", { name: "Buscar un agente" });
    await search.fill("desk0 5");
    await expect(nodes).toHaveCount(2);
    await shot("office-search");
    await search.fill("office 12");
    await expect(nodes).toHaveCount(2);
    await search.fill("nadie así");
    await expect(page.getByText("Nadie coincide con “nadie así”")).toBeVisible();
    await expect(map).toBeHidden();
    await search.fill("");

    await page.getByRole("radio", { name: "Lista" }).click();
    await expect(map).toBeHidden();
    const rows = page.locator(".agentsmap__list").getByRole("button");
    await expect.poll(() => rows.count()).toBeGreaterThan(45);
    await shot("office-list");
    await search.fill("olga");
    await expect(rows).toHaveCount(1);
    // The choice stays on this computer.
    await page.reload();
    await expect(page.getByRole("radio", { name: "Lista" })).toBeChecked();

    // The search of the whole panel opens an agent's card too.
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").getByRole("combobox").or(page.locator(".palette__input")).first().fill("desk4 1");
    await page.keyboard.press("Enter");
    await expect(agentCard(page).getByRole("heading", { name: "Desk4 1" })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
