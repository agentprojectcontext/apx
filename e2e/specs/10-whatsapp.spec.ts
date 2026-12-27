// WhatsApp, emulated: a line of its own linked with the QR from Channels › New channel, the owner's phone linked by writing to it, strangers asked
// about on the owner's phone, and the line turned into the owner's own phone ("Message yourself").
import { readFileSync } from "node:fs";
import { ACCOUNT_NAME, expect, newChannel, open, pickAccount, pickApp, rpc, test, until, world } from "./kit.ts";

// Done with the setup wizard: this spec must not depend on an earlier one having finished it.
test.beforeAll(async () => {
  await rpc("setup.finish");
});

const LINE = "5491100000001@s.whatsapp.net";
const ME = { phone: "5491100000007@s.whatsapp.net", name: "Mi teléfono" };
const FRIEND = { phone: "5491100000009@s.whatsapp.net", name: "Lucía" };
/** The owner's Telegram chat, linked by 06-telegram. */
const TELEGRAM_OWNER = 4242;

test("the owner links a line with the QR, then their own phone by writing to it", async ({ page }) => {
  await open(page);
  // A new account: the app, its code (asked for by itself) and who answers; nobody but the owner, for now.
  await newChannel(page);
  await pickApp(page, "WhatsApp");
  await expect(page.getByRole("img", { name: "Escaneá este código con tu teléfono" })).toBeVisible();

  await world.whatsapp.scan();
  const who = page.getByRole("dialog", { name: "¿Quién atiende?" });
  await expect(who.getByText("WhatsApp ya está conectado: +5491100000001")).toBeVisible();
  await who.getByRole("button", { name: /^Nadie/ }).click();
  await who.getByRole("button", { name: "Listo" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The rest of this spec is about codes and the owner's notices: the account answers people, as those made before did.
  const made = (
    await rpc<{ channels: Array<Record<string, unknown> & { id: string }> }>("channels.list")
  ).channels.find((c) => c.id === "whatsapp");
  expect(made).toMatchObject({ owner_only: true, strangers: "ask", research: "off" });
  await rpc("channels.set", {
    id: "whatsapp",
    channel: { type: "whatsapp", label: made?.label, agent_id: made?.agent_id, strangers: "pair" },
  });

  // "Message yourself" on a line of its own is nobody.
  const calls = await world.llmCalls();
  await world.whatsapp.fromOwner("hello from the line");
  await new Promise((r) => setTimeout(r, 300));
  expect(await world.llmCalls()).toBe(calls);

  await world.whatsapp.message(ME, "soy yo");
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  // Who wrote and waits is listed on top of the account's contacts; their number tells the owner it is their own phone.
  await page.getByRole("button", { name: "Editar cuenta" }).click();
  const settings = page.getByRole("dialog");
  await settings.getByRole("button", { name: /^Contactos/ }).click();
  const waiting = settings.getByRole("list", { name: "Esperan tu OK" });
  await expect(waiting.getByText("+5491100000007")).toBeVisible();
  await waiting.getByRole("button", { name: /^Más opciones de/ }).click();
  await page.getByRole("menuitem", { name: "Es mi número" }).click();
  await expect(waiting).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  // The owner's chat on the channel is Home, and opens a side panel like any chat.
  await page.getByRole("button", { name: "Artefactos" }).click();
  await expect(page.getByRole("complementary", { name: "Panel lateral" })).toBeVisible();

  await world.whatsapp.message(ME, "Remind me to call the bank");
  await until(async () =>
    (await world.whatsapp.sentTo(ME.phone)).some((t) => t.includes("Got it: Remind me to call the bank")),
  );
  // Both channels write into Home, and each message shows where it came from.
  const chat = page.getByRole("main");
  await expect(chat.getByText("Got it: Remind me to call the bank").first()).toBeVisible();
  await expect(chat.getByText("Remind me to stretch").first()).toBeVisible();
});

test("strangers 'ask me': whoever writes is an unreviewed contact, the owner hears who and what; unsilenced, they get answers", async ({
  page,
}) => {
  await open(page);
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await page.getByRole("button", { name: "Editar cuenta" }).click();
  await page.getByRole("button", { name: "Comportamiento" }).click();
  await page.getByRole("combobox", { name: "A quién le contesta" }).click();
  await page.getByRole("option", { name: "A quienes acepte" }).click();
  await expect(page.getByText("Cambios sin guardar")).toBeVisible();
  await page.getByRole("button", { name: "Guardar y cerrar" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await until(async () =>
    (await rpc<{ channels: Array<{ id: string; strangers: string }> }>("channels.list")).channels.some(
      (c) => c.id === "whatsapp" && c.strangers === "ask",
    ),
  );

  await world.whatsapp.message(FRIEND, "hola, ¿vamos el sábado?");
  // The owner linked Telegram earlier in this sandbox: their notices go there, with the buttons to decide.
  const notice = await until(async () =>
    (await world.sentTo(TELEGRAM_OWNER)).find((m) => m.text?.includes("+5491100000009")),
  );
  expect(notice.text).toContain("Lucía");
  expect(notice.text).toContain("¿vamos el sábado?");
  expect(await world.whatsapp.sentTo(FRIEND.phone)).toEqual([]);

  // In the panel they are a contact not reviewed yet: their message is in their chat, unanswered.
  // PRODUCT ISSUE: opened right after they wrote, the chat has no contact card until the panel reloads the contacts.
  await page.reload();
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await page.getByRole("button", { name: /^Lucía/ }).click();
  await expect(page.getByText("hola, ¿vamos el sábado?").last()).toBeVisible();
  const card = page.getByRole("complementary", { name: "Contacto" });
  await expect(card.getByRole("radio", { name: "No le contesta" })).toBeChecked();
  await card.getByRole("radio", { name: "Solo", exact: true }).click();
  await card.getByRole("button", { name: "Guardar", exact: true }).click();
  // The button is also off while it saves: written before it is saved, they are still not answered.
  await until(async () =>
    (
      await rpc<{ persons: Array<{ name: string; muted?: boolean; unreviewed?: boolean }> }>("contacts.list")
    ).persons.some((p) => p.name === "Lucía" && !p.muted && !p.unreviewed),
  );
  await expect(card.getByRole("button", { name: "Guardar", exact: true })).toBeDisabled();
  await world.whatsapp.message(FRIEND, "¿y a qué hora?");
  await until(async () => (await world.whatsapp.sentTo(FRIEND.phone)).some((t) => t.startsWith("Got it:")));
});

test("a contact's video plays in the chat's own player, and a document of any type downloads", async ({ page }) => {
  const mp4 = readFileSync(new URL("../fixtures/media/preview.mp4", import.meta.url));
  await world.whatsapp.media(FRIEND, {
    videoMessage: { caption: "Mirá cómo quedó", mimetype: "video/mp4", fileLength: mp4.length },
    bytes: mp4.toString("base64"),
  });
  await world.whatsapp.media(FRIEND, {
    documentMessage: { fileName: "planilla.ods", mimetype: "application/vnd.oasis.opendocument.spreadsheet" },
    bytes: Buffer.from("PK\u0003\u0004 hoja").toString("base64"),
  });
  await open(page);
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await page.getByRole("button", { name: /Lucía/ }).first().click();
  await expect(page.locator('video[aria-label="video.mp4"]')).toBeVisible();
  await expect(page.getByText("Mirá cómo quedó")).toBeVisible();
  const sheet = page.locator(".filechip", { hasText: "planilla.ods" });
  await expect(sheet.getByRole("button", { name: "Descargar" })).toBeVisible();
  await expect(page.getByText("[attached files]")).toHaveCount(0);
  await expect(page.getByText(/cannot read this kind/)).toHaveCount(0);
});

test("a video kept only as a placeholder: 'Recover files' asks the phone again and it plays in the chat", async ({
  page,
}) => {
  const mp4 = readFileSync(new URL("../fixtures/media/preview.mp4", import.meta.url));
  // What APX kept of a video before it read media: the words only. The phone still has the video.
  const answers = (await world.whatsapp.sentTo(FRIEND.phone)).length;
  const id = await world.whatsapp.message(FRIEND, "[video — APX cannot read this kind of message yet]");
  await until(async () => (await world.whatsapp.sentTo(FRIEND.phone)).length > answers);
  await world.whatsapp.keep(id, { videoMessage: { mimetype: "video/mp4" }, bytes: mp4.toString("base64") });
  await open(page);
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await page.getByRole("button", { name: /Lucía/ }).first().click();
  await expect(page.getByText(/cannot read this kind/)).toBeVisible();
  const calls = await world.llmCalls();

  await page.getByRole("button", { name: "Recuperar archivos" }).click();
  await expect(page.getByText("Se recuperaron 1 de 1 archivos")).toBeVisible();
  await expect(page.locator('video[aria-label="video.mp4"]').last()).toBeVisible();
  await expect(page.getByText(/cannot read this kind/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Recuperar archivos" })).toHaveCount(0);
  expect(await world.llmCalls()).toBe(calls);
});

test("the line turned into the owner's own phone: 'Message yourself' is the owner", async ({ page }) => {
  await open(page);
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await page.getByRole("button", { name: "Editar cuenta" }).click();
  await page.getByRole("switch", { name: "Esta línea es mi propio teléfono" }).click();
  await page.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();
  await expect(page.getByText("Todavía no está vinculado", { exact: false })).toBeHidden();
  await until(async () =>
    (await rpc<{ channels: Array<{ self_owner?: boolean; status: string }> }>("channels.list")).channels.some(
      (c) => c.self_owner && c.status === "running",
    ),
  );
  await world.whatsapp.fromOwner("now from my own phone");
  await until(async () => (await world.whatsapp.sentTo(LINE)).some((t) => t.includes("Got it: now from my own phone")));
});
