// Setting up how an account answers people by chatting (DECISIONS.md#d-347): from its settings to the card the owner
// turns on, and the account's own tools staying when the agent changes. Desktop and phone width, light and dark.
import path from "node:path";
import { fakeTelegram } from "../../apps/core/src/channels/fake-telegram.test-support.ts";
import { telegramAdapter } from "../../apps/core/src/channels/telegram.ts";
import { asCall, hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test, until } from "./kit.ts";

const SHOP = path.join(import.meta.dirname, "../../apps/core/src/mcp/fake-shop.test-support.mjs");
const TOKEN = "123456:TEST-channel-setup-page";

// The short view, as it opens for everyone.
test.use({ shortChannelSettings: true });

test("the owner sets up an account by chatting and turns on what the agent shows", async ({ page }, info) => {
  test.setTimeout(120_000);
  const tg = await fakeTelegram(TOKEN);
  const h = await hatsProject({ port: 0, channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) } });
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
  const wide = () => page.setViewportSize({ width: 1280, height: 860 });
  const both = async (name: string) => {
    await shot(`${name}-pc`);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(`${name}-tel`);
    await wide();
  };
  const account = () => h.store.settings.read("channels").find((c) => c.id === "tg");
  try {
    await h.apply();
    await h.call("setup.finish", {});
    await h.call("mcp.set", { name: "tienda", server: { command: process.execPath, args: [SHOP] } });
    await h.call("channels.set", {
      id: "tg",
      token: TOKEN,
      channel: {
        type: "telegram",
        label: "Acme ventas",
        agent_id: h.lead,
        strangers: "answer",
        concurrency: "queue",
        rooms: { rooms: [{ id: "-1001", name: "Clientes", mode: "useful" }], names: ["roby"] },
      },
    });
    await until(async () => (await h.call("channels.list", {})).channels[0]?.status === "running");
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await wide();
    await page.goto(`${h.env.core.url}/#view=channels`);
    await page.getByRole("button", { name: "Configuración de Acme ventas" }).click();
    const settings = page.getByRole("dialog", { name: "Acme ventas" });
    await expect(settings.getByText("Qué puede usar")).toBeVisible();
    await both("1-ajustes");

    await settings.getByRole("button", { name: /^Charlar con/ }).click();
    const chat = page.locator("section.chat");
    await expect(chat.getByText(/Armemos cómo atiendo Acme ventas/)).toBeVisible();
    await both("2-charla");
    const box = chat.locator(".chat__composer textarea");
    const service = (await h.call("attention.services", { channel: "tg" })).services[0]?.id;
    const tools = [
      { service, tool: "store_hours", mode: "alone" },
      { service, tool: "get_order", mode: "alone" },
      { service, tool: "add_wish", mode: "ask" },
    ];
    await box.fill(
      asCall("channel_propose", {
        tools,
        appointments: { how: "book", minutes: 30, hours: { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" } },
        knowledge: "Atendemos en Av. Siempreviva 100, de lunes a viernes.",
        rules: "No pasar descuentos.",
        web: { who: "everyone", only: ["github.com/acme/notas", "docs.acme.test"], never: ["gist.github.com"] },
        called_by: { names: [] },
        cannot: [{ what: "Cobrar", why: "Todavía no hay nada conectado para cobrar" }],
      }),
    );
    await box.press("Enter");
    const card = chat.locator(".chplan").last();
    await expect(card.getByText("Así voy a atender")).toBeVisible();
    await expect(card.getByText("Dar citas en tu calendario")).toBeVisible();
    await expect(
      card.getByText("Solo en github.com/acme/notas, docs.acme.test · Nunca en gist.github.com"),
    ).toBeVisible();
    await expect(card.getByText("En grupos y canales, contestar solo cuando me llaman")).toBeVisible();
    expect(account()?.knowledge).toBeUndefined();
    await card.scrollIntoViewIfNeeded();
    await both("3-tarjeta");
    await card.getByRole("button", { name: "Cambiar algo" }).click();
    await expect(box).toBeFocused();

    await card.getByRole("button", { name: "Prenderlo" }).click();
    await expect(card.getByText("Prendido")).toBeVisible();
    await expect(card.getByRole("button", { name: "Prenderlo" })).toHaveCount(0);
    expect(account()).toMatchObject({ appointment_minutes: 30, contacts: { appointments: "book", any_hour: true } });
    expect((await h.call("attention.tools", { channel: "tg" })).tools.map((g) => g.tool).sort()).toEqual([
      "store_hours",
    ]);
    expect(account()).toMatchObject({
      research: "everyone",
      web_sites: { only: ["github.com/acme/notas", "docs.acme.test"], never: ["gist.github.com"] },
      rooms: { names: [], rooms: [{ mode: "mention" }] },
    });
    await both("4-prendida");

    // One whose owner the core cannot tell opens its own step.
    await card.getByRole("button", { name: "Decidir" }).first().click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Probar" })).toBeVisible();
    await shot("5-decidir-pc");
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("[data-apx-mode]")) el.setAttribute("data-apx-mode", "dark");
    });
    await both("6-oscura");

    // The tools are the account's: they are in its settings, and stay with another agent.
    const other = (await h.call("agents.create", { slug: "night-desk", name: "Noche" })).id;
    const { id: _id, ...now } = account() ?? { id: "" };
    await h.call("channels.set", { id: "tg", channel: { ...now, contacts_agent_id: other } as never });
    await page.goto(`${h.env.core.url}/#view=channels`);
    await page.reload();
    await page.getByRole("button", { name: "Configuración de Acme ventas" }).click();
    await expect(settings.getByRole("button", { name: /Store hours/ })).toBeVisible();
    await expect(settings.getByRole("button", { name: "Charlar con Noche" })).toBeVisible();
    // Where it may look is the owner's to change there too.
    const only = settings.getByRole("textbox", { name: "Solo en estos sitios" });
    await only.fill("https://www.acme.test/ayuda/");
    await only.press("Enter");
    await expect(settings.getByText("acme.test/ayuda", { exact: true })).toBeVisible();
    await only.fill("notas");
    await only.press("Enter");
    await expect(settings.getByText("“notas” no es un sitio")).toBeVisible();
    // However many there are, the field stays inside the window.
    const field = settings.locator(".apx-taginput").first();
    const [inner, outer] = [await field.boundingBox(), await settings.boundingBox()];
    expect((inner?.x ?? 0) + (inner?.width ?? 0)).toBeLessThan((outer?.x ?? 0) + (outer?.width ?? 0));
    expect(inner?.x ?? 0).toBeGreaterThan(outer?.x ?? 0);
    await only.scrollIntoViewIfNeeded();
    await both("7-sitios");
    await settings.getByText("Qué puede usar").scrollIntoViewIfNeeded();
    await both("7-herramientas");
  } finally {
    await page.goto("about:blank");
    await h.close();
    await tg.close();
  }
});
