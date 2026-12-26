// A channel in three steps (the app, its token, who answers) and the short view its settings and cards open on, with
// everything else behind Advanced. WhatsApp's own three steps are in 10-whatsapp.
import type { Page } from "@playwright/test";
import { ACCOUNT_NAME, expect, open, pickApp, rpc, test, until, world } from "./kit.ts";

test.use({ shortChannelSettings: true });

type Account = {
  id: string;
  type: string;
  strangers: string;
  research?: string;
  owner_only?: boolean;
  contacts_agent_id?: string;
  limits?: { per_contact_hour: number };
  hours?: unknown;
};
const accounts = async () => (await rpc<{ channels: Account[] }>("channels.list")).channels;
const agents = async () =>
  (await rpc<{ agents: Array<{ id: string; name: string; serving?: boolean }> }>("agents.list")).agents;

/** The account the spec made: any of its kind but the sandbox's own. */
const added = async (type: "telegram" | "discord") =>
  (await accounts()).find((c) => c.type === type && !before.has(c.id));
let before = new Set<string>();

test.beforeEach(async () => {
  await rpc("setup.finish");
  before = new Set((await accounts()).map((c) => c.id));
});
test.afterEach(async () => {
  for (const c of await accounts()) if (!before.has(c.id)) await rpc("channels.set", { id: c.id, channel: null });
  for (const a of await agents()) if (a.serving) await rpc("agents.archive", { agent: a.id });
});

async function connect(page: Page, app: "Telegram" | "Discord", token: string) {
  await open(page, "#view=channels");
  await page.getByRole("region", { name: "Canales" }).getByRole("button", { name: "Nuevo canal" }).click();
  await pickApp(page, app);
  const dialog = page.getByRole("dialog", { name: `Conectar ${app}` });
  await dialog.getByRole("textbox", { name: "Token del bot" }).fill(token);
  await dialog.getByRole("button", { name: "Conectar", exact: true }).click();
  const who = page.getByRole("dialog", { name: "¿Quién atiende?" });
  await expect(who).toBeVisible();
  return who;
}

test("Telegram: a new agent answers anyone, with the owner's words for it, and its chat opens", async ({ page }) => {
  const { token } = await world.info();
  const who = await connect(page, "Telegram", token);
  // It is chosen already, and nobody of the owner's own is offered.
  await expect(who.getByRole("button", { name: /^Recepción/ })).toHaveAttribute("aria-current", "true");
  await expect(who.locator(".chnew__list").getByRole("button")).toHaveCount(2);
  await who.getByRole("button", { name: "Escribir" }).click();
  await who.getByRole("textbox", { name: "Personalidad" }).fill("Cálida y breve.");
  // Until Done, nobody is answered and no agent is made.
  expect(await added("telegram")).toMatchObject({ strangers: "ask" });
  expect((await agents()).some((a) => a.serving)).toBe(false);
  await who.getByRole("button", { name: "Listo" }).click();

  await expect(page.locator("section.chat").getByText(/Contame qué hacen/)).toBeVisible();
  const made = (await agents()).find((a) => a.serving);
  expect(made?.name).toBe("Recepción");
  expect(await added("telegram")).toMatchObject({
    strangers: "answer",
    research: "off",
    contacts_agent_id: made?.id,
    limits: { per_contact_hour: 20 },
  });
  expect(await rpc("channels.guide", { agent: made?.id })).toMatchObject({ text: "Cálida y breve." });

  // It is not one of the agents the owner starts a chat with.
  await page.getByRole("combobox", { name: "Nuevo chat" }).first().click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await expect(page.getByRole("option", { name: /Recepción/ })).toHaveCount(0);
});

test("Discord: leaving before Done leaves no account and no agent; a personal one waits for the owner", async ({
  page,
}) => {
  const { discord } = await world.info();
  const who = await connect(page, "Discord", discord);
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "¿Dejarlo sin terminar?" });
  await ask.getByRole("button", { name: "Dejarlo" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await until(async () => !(await added("discord")));
  expect((await agents()).some((a) => a.serving)).toBe(false);

  await connect(page, "Discord", discord);
  await who.getByRole("radio", { name: "Personal" }).click();
  await expect(who.getByText("No le contesta a nadie sin que lo aceptes.")).toBeVisible();
  await who.getByRole("button", { name: "Listo" }).click();
  await expect(page.locator("section.chat").getByText(/Contame qué hacen/)).toBeVisible();
  expect(await added("discord")).toMatchObject({ strangers: "ask" });
});

test("settings open on the short view; Advanced shows every part, and it opens short again", async ({ page }) => {
  await open(page, "#view=channels");
  const gear = page.getByRole("button", { name: `Configuración de ${ACCOUNT_NAME.telegram}` });
  await gear.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("A quién le contesta")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Comportamiento" })).toHaveCount(0);
  // Nothing about a trade: bookings and orders are in Advanced alone.
  await expect(dialog.getByText(/Citas|pedidos/)).toHaveCount(0);

  // A schedule that is not the usual one is summed up, with the way to it.
  await dialog.getByRole("combobox", { name: "¿Cuándo contesta?" }).click();
  await page.getByRole("option", { name: "En un horario" }).click();
  await dialog.getByRole("button", { name: "Listo" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await until(async () => Boolean((await accounts()).find((c) => c.id === "telegram")?.hours));

  // Who is blocked is counted here, and pasted here.
  await gear.click();
  await dialog.getByRole("button", { name: "Ver: Contactos" }).click();
  await dialog.getByRole("button", { name: "Bloquear a alguien" }).click();
  await dialog.getByRole("textbox", { name: "A quién bloquear" }).fill("66012399");
  await dialog.getByRole("button", { name: "Bloquear", exact: true }).click();
  await expect(dialog.getByText("Bloqueados · 1")).toBeVisible();
  await dialog.getByRole("button", { name: "Desbloquear a 66012399" }).click();
  await expect(dialog.getByText("Bloqueados · 1")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Volver" }).click();

  await dialog.getByRole("switch", { name: "Avanzado" }).click();
  for (const part of ["Cuenta", "Comportamiento", "Stickers", "Grupos", "Contactos"])
    await expect(dialog.getByRole("button", { name: new RegExp(`^${part}`) })).toBeVisible();
  // Advanced is only for now: closing and opening again starts on the short view.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await gear.click();
  await expect(dialog.getByText("A quién le contesta")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Comportamiento/ })).toHaveCount(0);
  await dialog.getByRole("switch", { name: "Avanzado" }).click();
  await dialog.getByRole("button", { name: /^Comportamiento/ }).click();
  await dialog.getByRole("combobox", { name: "¿Cuándo contesta?" }).click();
  await page.getByRole("option", { name: "Siempre" }).click();
  await dialog.getByRole("switch", { name: "Avanzado" }).click();
  await expect(dialog.getByRole("combobox", { name: "¿Cuándo contesta?" })).toHaveText(/Siempre/);
  // What was changed in one view is saved from the other.
  await dialog.getByRole("button", { name: "Listo" }).click();
  await until(async () => !(await accounts()).find((c) => c.id === "telegram")?.hours);
});

test("a new agent is asked about first: cancelling leaves nothing, and Undo gives the account back", async ({
  page,
}) => {
  await open(page, "#view=channels");
  await page.getByRole("button", { name: `Configuración de ${ACCOUNT_NAME.telegram}` }).click();
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "Quién atiende a la gente" });
  const account = async () => (await accounts()).find((c) => c.id === "telegram");
  const before = await account();
  const serving = async () => (await agents()).filter((a) => a.serving).length;
  const had = await serving();
  const step = page.getByRole("dialog", { name: "Agente nuevo para atender" });
  const ask = async () => {
    await picker.click();
    await page.getByRole("button", { name: "Agente nuevo para atender" }).click();
    await expect(step.getByRole("textbox", { name: "Nombre" })).not.toHaveValue("");
  };
  await ask();
  await step.getByRole("textbox", { name: "Nombre" }).fill("Mostrador");
  await step.getByRole("button", { name: "Cancelar" }).click();
  await expect(step).toHaveCount(0);
  expect(await serving()).toBe(had);
  expect(await account()).toEqual(before);

  await ask();
  await step.getByRole("textbox", { name: "Nombre" }).fill("Mostrador");
  await step.getByRole("button", { name: "Crear y poner a atender" }).click();
  await expect(picker).toHaveText(/Mostrador/);
  const made = (await agents()).find((a) => a.name === "Mostrador");
  expect(made?.serving).toBe(true);
  expect(await account()).toMatchObject({ contacts_agent_id: made?.id });
  await expect(dialog.getByRole("button", { name: "Abrir a Mostrador" }).first()).toBeVisible();

  // Whoever answered before stays in the list, and Undo gives it back and takes the new one away.
  await dialog.getByRole("button", { name: "Deshacer" }).click();
  await until(async () => (await serving()) === had);
  expect((await account())?.contacts_agent_id).toBe(before?.contacts_agent_id);
  await expect(picker).not.toHaveText(/Mostrador/);
});

test("a contact's card: how they are answered in one choice, and their other settings one switch away", async ({
  page,
}) => {
  const who = { phone: "5491100000031@s.whatsapp.net", name: "Carla" };
  await world.whatsapp.message(who, "hola");
  await open(page, "#channel=whatsapp");
  await page
    .locator(".chan__rows")
    .getByRole("button", { name: /^Carla/ })
    .first()
    .click();
  const card = page.getByRole("complementary", { name: "Contacto" });
  if (!(await card.isVisible())) await page.getByRole("button", { name: "Abrir el contacto" }).first().click();
  await expect(card.getByRole("combobox", { name: "Relación" })).toHaveCount(0);
  await card.getByRole("radio", { name: "Te muestra antes" }).click();
  await card.getByRole("textbox", { name: "Qué tiene que saber" }).fill("Prefiere mañana.");
  await card.getByRole("button", { name: "Guardar" }).click();
  const saved = async () =>
    (
      await rpc<{ persons: Array<{ id: string; name: string; supervised?: boolean; muted?: boolean; note?: string }> }>(
        "contacts.list",
      )
    ).persons.find((p) => p.name === "Carla");
  await until(async () => (await saved())?.supervised === true);
  expect(await saved()).toMatchObject({ muted: false, note: "Prefiere mañana." });
  await card.getByRole("switch", { name: "Avanzado" }).click();
  await expect(card.getByRole("combobox", { name: "Relación" })).toBeVisible();
  await expect(card.getByRole("radio", { name: "Te muestra antes" })).toBeChecked();
  const id = (await saved())?.id;
  if (id) await rpc("contacts.remove", { id });
});
