// Channels, a screen of its own: every account with who answers it and what waits there, and each account's settings
// in a dialog of parts, saved together. Builds on the setup's Telegram and WhatsApp accounts.
import { ACCOUNT_NAME, expect, menuRow, open, openSection, pickAccount, rpc, test, until } from "./kit.ts";

type Listed = {
  channels: Array<{
    id: string;
    label: string;
    concurrency: string;
    limits?: { per_contact_hour: number; per_account_hour: number };
  }>;
};

test("the Channels screen lists every account, filters by app and opens each one's chats or settings", async ({
  page,
}) => {
  await open(page);
  // The sidebar's Channels section leads there too, narrow sidebar included.
  const accounts = await openSection(page, "Canales");
  await expect(accounts.getByRole("button", { name: "Administrar canales" })).toBeVisible();
  await page.keyboard.press("Escape");
  // From an account's Inbox, the account switcher leads to the screen with every account.
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await page.locator(".inbox__accountbtn").click();
  await page.getByRole("dialog", { name: "Cuentas" }).getByRole("button", { name: "Administrar canales" }).click();
  const screen = page.getByRole("region", { name: "Canales" });
  await expect(screen.getByRole("heading", { name: "Canales" })).toBeVisible();
  await expect(screen.locator(".chs__main", { hasText: ACCOUNT_NAME.telegram })).toBeVisible();
  await expect(screen.locator(".chs__main", { hasText: ACCOUNT_NAME.whatsapp })).toBeVisible();

  const filter = screen.getByRole("group", { name: "Canales" });
  await filter.getByRole("button", { name: /^WhatsApp/ }).click();
  await expect(screen.locator(".chs__main", { hasText: ACCOUNT_NAME.telegram })).toHaveCount(0);
  await filter.getByRole("button", { name: /^Todas/ }).click();

  // Right click: the same actions as in the sidebar.
  await screen.locator(".chs__main", { hasText: ACCOUNT_NAME.telegram }).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Contactos" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Each row's tools are icons.
  const row = screen.locator(".chs__row", { hasText: ACCOUNT_NAME.telegram });
  await expect(row.getByRole("button", { name: `Contactos de ${ACCOUNT_NAME.telegram}` })).toBeVisible();
  await expect(row.getByRole("button", { name: "Abrir" })).toHaveCount(0);
  await screen.locator(".chs__main", { hasText: ACCOUNT_NAME.telegram }).click();
  await expect(page.getByRole("button", { name: "Configuración del canal" })).toBeVisible();
});

test("an account's settings: parts on the left, edits wait for Save, Discard puts them back", async ({ page }) => {
  await open(page, "#view=channels");
  await page.getByRole("button", { name: `Configuración de ${ACCOUNT_NAME.whatsapp}` }).click();
  // Its name is the account's: it changes with a rename below.
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Cuenta" })).toBeVisible();

  await dialog.getByRole("button", { name: "Comportamiento" }).click();
  const before = (await rpc<Listed>("channels.list")).channels.find((c) => c.id === "whatsapp")?.concurrency;
  await dialog.getByRole("radio", { name: before === "queue" ? "Interrumpe" : "Espera" }).click();
  await expect(dialog.getByText("Cambios sin guardar")).toBeVisible();
  // Nothing reached the core yet.
  expect((await rpc<Listed>("channels.list")).channels.find((c) => c.id === "whatsapp")?.concurrency).toBe(before);
  await dialog.getByRole("button", { name: "Descartar" }).click();
  await expect(dialog.getByText("Guardado en APX")).toBeVisible();

  // Its limits on answers to contacts: typed, kept on Save.
  const perContact = dialog.getByRole("spinbutton", { name: "Respuestas por hora a un contacto" });
  await expect(perContact).toHaveValue("20");
  await perContact.fill("12");
  await perContact.blur();
  await dialog.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();
  await until(async () =>
    (await rpc<Listed>("channels.list")).channels.some(
      (c) => c.id === "whatsapp" && c.limits?.per_contact_hour === 12 && c.limits.per_account_hour === 0,
    ),
  );

  // A name typed and saved shows in the lists; the old one comes back the same way.
  await dialog.getByRole("button", { name: /^Cuenta/ }).click();
  await dialog.getByRole("textbox", { name: "Nombre" }).fill("Personal");
  await dialog.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();
  await until(async () =>
    (await rpc<Listed>("channels.list")).channels.some((c) => c.id === "whatsapp" && c.label === "Personal"),
  );
  await expect(dialog.locator(".acct__title")).toHaveText("Personal");
  await dialog.getByRole("textbox", { name: "Nombre" }).fill("WhatsApp");
  await expect(dialog.getByText("Cambios sin guardar")).toBeVisible();
  await dialog.getByRole("button", { name: "Guardar y cerrar" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await until(async () =>
    (await rpc<Listed>("channels.list")).channels.some((c) => c.id === "whatsapp" && c.label === "WhatsApp"),
  );
});

test("leaving with unsaved edits asks first; contacts and what went out are listed per account", async ({ page }) => {
  await open(page, "#view=channels");
  await page.getByRole("button", { name: `Configuración de ${ACCOUNT_NAME.whatsapp}` }).click();
  const dialog = page.getByRole("dialog", { name: ACCOUNT_NAME.whatsapp });
  await dialog.getByRole("button", { name: "Comportamiento" }).click();
  await dialog.getByRole("combobox", { name: "¿Cuándo contesta?" }).click();
  await page.getByRole("option", { name: "En un horario" }).click();
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "¿Descartar los cambios?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog.getByText("Cambios sin guardar")).toBeVisible();
  await dialog.getByRole("button", { name: "Descartar" }).click();

  // What the agent cannot solve reaches the owner as a task, for everyone on the account.
  const tasks = dialog.getByRole("switch", { name: "Lo que no puede resolver te llega como tarea" });
  await tasks.click();
  await dialog.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();
  await until(async () =>
    (await rpc<{ channels: Array<{ id: string; contacts?: { requests?: boolean } }> }>("channels.list")).channels.some(
      (c) => c.id === "whatsapp" && c.contacts?.requests === true,
    ),
  );
  await tasks.click();
  await dialog.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();

  // Contacts: everyone on the account, and Add contact. A click opens someone's card right there.
  await dialog.getByRole("button", { name: /^Contactos/ }).click();
  await expect(dialog.getByRole("button", { name: /Lucía/ }).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Agregar contacto" }).click();
  await dialog.getByRole("textbox", { name: "Nombre" }).fill("Northwind");
  await dialog.getByRole("textbox", { name: "Su dirección en WhatsApp" }).fill("+5491100000011");
  await dialog.getByRole("button", { name: "Agregar contacto" }).last().click();
  const line = dialog.getByRole("listitem").filter({ hasText: "Northwind" });
  await line
    .getByRole("button", { name: /Northwind/ })
    .first()
    .click();
  await expect(line.getByRole("button", { name: "Ir al chat" })).toBeVisible();

  // Something typed there is asked about before opening someone else, and Save keeps it with the rest.
  await line.getByRole("textbox", { name: "Apodo" }).fill("North");
  await dialog.getByRole("button", { name: /Lucía/ }).first().click();
  await ask.getByRole("button", { name: "Cancelar" }).click();
  await dialog.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();
  const northwind = async () =>
    (await rpc<{ persons: Array<{ name: string; nickname?: string; role: string }> }>("contacts.list")).persons.find(
      (p) => p.name === "Northwind",
    );
  await until(async () => (await northwind())?.nickname === "North");

  // Blocked and let back in from the same line; forgetting says what goes and what stays before it does.
  await line.getByRole("button", { name: "Bloquear a Northwind" }).click();
  await expect(line.getByText("Bloqueado", { exact: true })).toBeVisible();
  await line.getByRole("button", { name: "Desbloquear a Northwind" }).click();
  await until(async () => (await northwind())?.role === "contact");
  await line.getByRole("button", { name: "Más opciones de Northwind" }).click();
  await page.getByRole("menuitem", { name: "Olvidar" }).click();
  const forget = page.getByRole("dialog", { name: "¿Olvidar a Northwind?" });
  await expect(forget.getByText(/^Quedan el chat y las tareas/)).toBeVisible();
  await expect(forget.getByText("No se puede deshacer.")).toBeVisible();
  await forget.getByRole("button", { name: "Olvidar" }).click();
  await until(async () => !(await northwind()));
  await expect(dialog.getByRole("button", { name: /Northwind/ })).toHaveCount(0);

  // Activity: what went out on this account.
  await dialog.getByRole("button", { name: "Actividad" }).click();
  await expect(dialog.getByText("Got it: Remind me to call the bank").first()).toBeVisible();
});

test("New channel lists every app, the usual ones first; going back or closing leaves no account", async ({ page }) => {
  const ids = async () => (await rpc<Listed>("channels.list")).channels.map((c) => c.id).sort();
  const before = await ids();
  await open(page, "#view=channels");
  await page.getByRole("region", { name: "Canales" }).getByRole("button", { name: "Nuevo canal" }).click();
  const pick = page.getByRole("dialog", { name: "Nuevo canal", exact: true });
  for (const app of ["WhatsApp", "Telegram", "Email", "Discord"])
    await expect(pick.getByRole("button", { name: new RegExp(`^${app}`) })).toBeInViewport();
  // The rest go on under the edge: how many are left is said, and going down brings them.
  const more = pick.getByRole("button", { name: /^\d+ más$/ });
  await expect(more).toBeVisible();
  const last = pick.getByRole("button", { name: /^LINE/ });
  await expect(last).not.toBeInViewport();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(more).toHaveCount(0);
  await pick.getByRole("button", { name: /^Telegram/ }).click();
  const dialog = page.getByRole("dialog", { name: "Conectar Telegram" });
  await expect(dialog.getByRole("button", { name: "Conectar", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Volver" }).click();
  await expect(pick).toBeVisible();
  await pick.getByRole("button", { name: "Cerrar" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await ids()).toEqual(before);
});

test("in the folded sidebar the channels list names Manage channels in words", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 560 });
  await open(page);
  const sidebar = page.locator(".sidebar");
  await expect(sidebar).toHaveClass(/is-rail/);
  await (await menuRow(page, "Canales")).click();
  const manage = page.getByRole("button", { name: "Administrar canales" });
  await expect(manage.locator(".apx-nav__label")).toHaveText("Administrar canales");
});

test("an account picked under Channels lights Channels, and Inbox leads back to every chat", async ({ page }) => {
  await open(page);
  const sidebar = page.locator(".sidebar");
  await (await menuRow(page, "Canales")).click();
  const list = page.getByRole("dialog", { name: "Canales" });
  await list.getByRole("button", { name: ACCOUNT_NAME.whatsapp, exact: true }).click();
  // The Inbox narrowed to that account: its header, and Channels is where the owner is.
  await expect(page.locator(".inbox__accountbtn")).toBeVisible();
  const inbox = sidebar.getByRole("button", { name: /^Inbox/ }).first();
  await expect(inbox).not.toHaveClass(/is-active/);
  await inbox.click();
  await expect(page.locator(".inbox__accountbtn")).toHaveCount(0);
  await expect(page.locator(".inbox__title")).toHaveText("Inbox");
  await expect(inbox).toHaveClass(/is-active/);
});

test("an account picked under Channels opens its newest chat, not the one that was open", async ({ page }) => {
  const { threads } = await rpc<{
    threads: Array<{ id: string; updated_at: string; archived?: boolean; channel?: { id: string } }>;
  }>("threads.list");
  const newest = threads
    .filter((t) => t.channel?.id === "whatsapp" && !t.archived)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  expect(newest).toBeTruthy();
  await open(page, "#thread=home");
  await pickAccount(page, ACCOUNT_NAME.whatsapp);
  await expect(page.locator(".inbox__accountbtn")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`thread=${newest?.id}`));
});
