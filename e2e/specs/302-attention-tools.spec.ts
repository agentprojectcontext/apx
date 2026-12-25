// What an agent may do for other people, set up by the owner on its page: a connected service's tool, one made out of a
// file, a check that what it shows is theirs, a hat and its words. At desktop and phone width, light and dark.
import fs from "node:fs";
import path from "node:path";
import { retireConsult } from "../../apps/core/src/channels/consult-retired.ts";
import { fakeTelegram } from "../../apps/core/src/channels/fake-telegram.test-support.ts";
import { telegramAdapter } from "../../apps/core/src/channels/telegram.ts";
import { asCall, hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { agentCard, cardPage } from "../card.ts";
import { expect, test, until } from "./kit.ts";

const SHOP = path.join(import.meta.dirname, "../../apps/core/src/mcp/fake-shop.test-support.mjs");
const TOKEN = "123456:TEST-attention-page";
const ANA = { id: 9001, name: "Ana", username: "ana" };
const FILE = `let text = "";
for await (const b of process.stdin) text += b;
const orders = { 1042: { cliente: { telegram: "9001" }, estado: "En camino" }, 2077: { cliente: { telegram: "9002" }, estado: "PRIVADO" } };
console.log(JSON.stringify(orders[JSON.parse(text).numero_de_pedido] ?? {}));
`;

test("the owner gives an agent tools for other people, and it answers with them", async ({ page }, info) => {
  test.setTimeout(180_000);
  const tg = await fakeTelegram(TOKEN);
  const h = await hatsProject({ port: 0, channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) } });
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
  const wide = () => page.setViewportSize({ width: 1280, height: 800 });
  const phone = () => page.setViewportSize({ width: 390, height: 844 });
  const both = async (name: string) => {
    await shot(`${name}-pc`);
    await phone();
    await shot(`${name}-tel`);
    await wide();
  };
  try {
    fs.writeFileSync(path.join(h.root, "pedidos.mjs"), FILE);
    await h.apply();
    await h.call("setup.finish", {});
    await h.call("mcp.set", { name: "tienda", server: { command: process.execPath, args: [SHOP] } });
    await h.call("channels.set", {
      id: "tg",
      token: TOKEN,
      channel: { type: "telegram", label: "Acme", agent_id: h.lead, strangers: "answer", concurrency: "queue" },
    });
    await until(async () => (await h.call("channels.list", {})).channels[0]?.status === "running");
    await page.addInitScript(() => {
      if (location.protocol === "http:")
        localStorage.setItem("apx.prefs", JSON.stringify({ language: "es", channelView: "advanced" }));
    });
    await wide();
    await page.goto(`${h.env.core.url}/#project=${h.project}&tab=team`);
    // The project's one agent has its card instead of a tab: a link to the tab opens it.
    const editor = agentCard(page);
    await cardPage(page, "Qué puede hacer con la gente");
    await expect(editor.getByRole("button", { name: "Sumar algo" })).toBeVisible();
    await expect(editor.getByText("Acme", { exact: true }).last()).toBeVisible();
    await both("1-vacia");

    // A connected service's: an order by its number, allowed only once the owner said what in its answer is theirs.
    await editor.getByRole("button", { name: "Sumar algo" }).click();
    const add = page.getByRole("dialog").last();
    await expect(add.getByText("tienda")).toBeVisible();
    await both("2-sumar");
    await add.getByText("tienda").click();
    await expect(add.getByText("Get order")).toBeVisible();
    await both("3-servicio");
    await add.getByText("Get order").click();
    await expect(add.getByRole("button", { name: "Sumar", exact: true })).toBeDisabled();
    await add.getByRole("textbox", { name: "Number" }).fill("1042");
    await add.getByRole("button", { name: "Probar" }).click();
    await expect(add.getByText("¿Qué dice de quién es?")).toBeVisible();
    await both("4-probar");
    await add.getByRole("button", { name: /9001/ }).click();
    await add.getByRole("combobox", { name: "Cómo la reconoce" }).click();
    await page.getByRole("option", { name: "Por su usuario en el canal" }).click();
    // What the agent reads: the order, and nothing that may be about somebody else until the owner marks it.
    await expect(add.getByRole("checkbox", { name: /^Status/ })).toBeChecked();
    await expect(add.getByRole("checkbox", { name: /^Recent › Street/ })).not.toBeChecked();
    await add.getByRole("checkbox", { name: /^Margin/ }).click();
    await both("5-comprobado");
    await add.getByRole("checkbox", { name: /^Recent › Street/ }).scrollIntoViewIfNeeded();
    await both("5b-puede-leer");
    await add.getByRole("button", { name: "Sumar", exact: true }).click();
    await expect(editor.getByRole("button", { name: /Get order/ })).toBeVisible();

    // One out of a file of the project.
    await editor.getByRole("button", { name: "Sumar algo" }).click();
    await add.getByText("Hechas por vos").click();
    await add.getByRole("button", { name: "Hacer una" }).click();
    await add.getByRole("textbox", { name: "Nombre" }).fill("Estado de pedido");
    await add.getByRole("textbox", { name: "Para qué sirve" }).fill("Dice cómo va un pedido, por su número");
    await add
      .getByRole("radio", { name: "Un archivo" })
      .or(add.getByRole("button", { name: "Un archivo" }))
      .click();
    await add.getByRole("textbox", { name: "Archivo del proyecto" }).fill("pedidos.mjs");
    await add.getByRole("textbox", { name: "Qué es, ej.: El número" }).fill("Número de pedido");
    await add.getByRole("button", { name: "Agregar" }).click();
    await both("6-hacer");
    await add.getByRole("button", { name: "Seguir" }).click();
    await add.getByRole("textbox", { name: "Número de pedido" }).fill("1042");
    await add.getByRole("button", { name: "Probar" }).click();
    await add.getByRole("button", { name: /9001/ }).click();
    await add.getByRole("combobox", { name: "Cómo la reconoce" }).click();
    await page.getByRole("option", { name: "Por su usuario en el canal" }).click();
    await add.getByRole("button", { name: "Sumar", exact: true }).click();
    await expect(editor.getByRole("button", { name: /Estado de pedido/ })).toBeVisible();

    // One that cannot be undone starts asking, and says so before it is let go alone.
    await editor.getByRole("button", { name: "Sumar algo" }).click();
    await add.getByText("tienda").click();
    await add.getByText("Cancel order").click();
    await expect(add.getByText("¿De quién es lo que puede cambiar?")).toBeVisible();
    await both("7a-cambio");
    const pick = (name: string) => add.getByRole("radio", { name }).or(add.getByRole("button", { name })).first();
    await pick("Según la charla").click();
    await pick("Lo hace solo").click();
    await expect(add.getByText(/Esto no se puede deshacer/)).toBeVisible();
    await both("7b-segun-la-charla");
    await pick("Solo lo suyo").click();
    await pick("Te pregunta antes").click();
    await add.getByRole("combobox", { name: "Order id" }).click();
    await page.getByRole("option", { name: "Lo completa el agente según la charla" }).click();
    await both("7c-pregunta");
    await add.getByRole("button", { name: "Sumar", exact: true }).click();
    await expect(editor.getByRole("button", { name: /Cancel order/ })).toBeVisible();

    const hat = editor.getByRole("button", { name: "Writes the copy" });
    await hat.click();
    const words = page.getByRole("dialog", { name: "Writes the copy" });
    await expect(words.getByText(/Write in short sentences/)).toBeVisible();
    await both("7d-sombrero");
    await words.getByRole("button", { name: "Usar para atender" }).click();
    await expect(hat).toHaveAttribute("aria-pressed", "true");
    await editor.getByRole("textbox", { name: "Cómo atiende" }).fill("Pedí el número antes de buscar un pedido.");
    await hat.focus();
    await until(async () => (await h.call("channels.guide", { agent: h.lead })).text.startsWith("Pedí el número"));
    await editor.getByRole("button", { name: "Sumar algo" }).scrollIntoViewIfNeeded();
    await both("8-llena");
    await phone();
    await editor.getByRole("textbox", { name: "Cómo atiende" }).scrollIntoViewIfNeeded();
    await shot("8-llena-abajo-tel");
    await wide();
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("[data-apx-mode]")) el.setAttribute("data-apx-mode", "dark");
    });
    await both("9-oscura");

    tg.message(ANA, asCall("own_estado_de_pedido", { numero_de_pedido: "1042" }));
    await until(async () => JSON.stringify(tg.messagesTo(ANA.id)).includes("En camino"));
    tg.message(ANA, asCall("own_estado_de_pedido", { numero_de_pedido: "2077" }));
    await until(async () => tg.messagesTo(ANA.id).length > 1);
    expect(JSON.stringify(tg.messagesTo(ANA.id))).not.toContain("PRIVADO");

    // Their card: the number the service knows them by, and what was done for them.
    const chat = h.store.threads.byConversation("tg", String(ANA.id))?.id ?? "";
    await page.goto(`${h.env.core.url}/#thread=${chat}`);
    await page.reload();
    const code = page.getByRole("textbox", { name: "Número de cliente" });
    await code.fill("C-77");
    await code.press("Enter");
    await until(
      async () =>
        (await h.call("contacts.code", { person: h.store.persons.byAddress("tg", String(ANA.id))?.id ?? "" })).code ===
        "C-77",
    );
    await expect(page.getByText("Qué se hizo por esta persona")).toBeVisible();
    await page.getByText("Qué se hizo por esta persona").scrollIntoViewIfNeeded();
    await shot("10-ficha-pc");
    // On a phone the card covers the chat, opened from its header.
    await phone();
    await page.getByRole("button", { name: /^Abrir el contacto de Ana/ }).click();
    await page.getByText("Qué se hizo por esta persona").scrollIntoViewIfNeeded();
    await shot("10-ficha-tel");
    await page.locator(".chan__card").getByRole("button", { name: "Cerrar" }).click();

    // What cannot be undone waits for the owner, with everything it is about to send.
    tg.message(ANA, asCall("mcp_tienda_cancel_order", { order_id: "1042" }));
    await until(async () => h.store.inputs.pending(chat).length === 1);
    await expect(page.getByText(/cancel order \(1042\)/i).first()).toBeVisible();
    await shot("11-confirmar-tel");
    await wide();
    await shot("11-confirmar-pc");

    // An account that could ask the super-agent: one notice says what changed there.
    h.store.settings.set(
      "channels",
      JSON.stringify(h.store.settings.read("channels").map((c) => ({ ...c, audience_consult: true }))),
    );
    retireConsult(h.store, h.db);
    await page.getByRole("button", { name: /avisos? para vos$/ }).click();
    await expect(page.getByText("Tus agentes atienden sin el superagente")).toBeVisible();
    await both("12-aviso");
  } finally {
    await page.goto("about:blank");
    await h.close();
    await tg.close();
  }
});
