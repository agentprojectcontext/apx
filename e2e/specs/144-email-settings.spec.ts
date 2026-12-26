// An email account's settings fit mail: the owner types their own addresses instead of a code, there is no Home switch
// and no "while it works" choice, and strangers are only listed (no mail goes to them).
import { expect, open, rpc, test, until } from "./kit.ts";

type Person = { role: string; addresses: Array<{ channel: string; external_id: string }> };

test("email settings: own addresses typed, no Home or while-it-works choice, strangers only listed", async ({
  page,
}) => {
  // Its servers are not there: the account shows an error, and its settings still open.
  const { id } = await rpc<{ id: string }>("channels.add", {
    type: "email",
    label: "Northwind support",
    email: {
      address: "support@northwind.example",
      imap: { host: "127.0.0.1", port: 9, tls: "none" },
      smtp: { host: "127.0.0.1", port: 9, tls: "none" },
      mailbox: "INBOX",
      allowed: [],
      trust_unverified: false,
    },
    token: "app-password-0000",
  });
  try {
    // Straight to the account: with many accounts the sidebar folds some of them away.
    await open(page, `#channel=${id}`);
    await page.getByRole("button", { name: "Configuración del canal" }).click();
    const dialog = page.getByRole("dialog");

    const mine = dialog.getByRole("textbox", { name: "Tus direcciones" });
    await mine.fill("owner@example.org");
    await mine.press("Enter");
    await until(async () => {
      const { persons } = await rpc<{ persons: Person[] }>("contacts.list");
      return persons.find((p) => p.role === "owner")?.addresses.some((a) => a.channel === id);
    });
    await expect(dialog.getByText("owner@example.org")).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Código" })).toHaveCount(0);

    const never = dialog.getByRole("textbox", { name: "No leer nunca" });
    await never.fill("@spam.example");
    await never.press("Enter");
    await page.getByRole("button", { name: /^Guardar (⌘|Ctrl)/ }).click();
    await until(async () => {
      const { channels } = await rpc<{ channels: Array<{ id: string; email?: { blocked: string[] } }> }>(
        "channels.list",
      );
      return channels.find((c) => c.id === id)?.email?.blocked.includes("@spam.example");
    });

    // Who answers sits at the top of Behavior: no menu of its own.
    await expect(dialog.getByRole("button", { name: "Quién responde" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Comportamiento" }).click();
    await expect(dialog.getByText("Con quién hablás")).toBeVisible();
    await expect(dialog.getByText("Tus mensajes")).toHaveCount(0);
    await expect(dialog.getByText("¿Cuándo contesta?")).toBeVisible();
    await expect(dialog.getByText("Mientras trabaja")).toHaveCount(0);

    // A stranger's mail never gets a code: waiting for the owner's yes is the choice.
    await dialog.getByRole("combobox", { name: "A quién le contesta" }).click();
    await expect(page.getByRole("option", { name: "Con un código" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  } finally {
    await rpc("channels.set", { id, channel: null });
  }
});

test("a sender's card: never read the whole domain first, which covers the address too", async ({ page }) => {
  const { id } = await rpc<{ id: string }>("channels.add", {
    type: "email",
    label: "Northwind sales",
    email: {
      address: "sales@northwind.example",
      imap: { host: "127.0.0.1", port: 9, tls: "none" },
      smtp: { host: "127.0.0.1", port: 9, tls: "none" },
      mailbox: "INBOX",
      allowed: [],
      trust_unverified: false,
    },
    token: "app-password-0000",
  });
  try {
    const sender = await rpc<{ id: string }>("contacts.set", { name: "Acme news" });
    await rpc("contacts.address", { channel: id, address: "news@acme.example", person: sender.id });
    await open(page, `#channel=${id}`);
    await page
      .locator(".chan__rows")
      .getByRole("button", { name: /Acme news/ })
      .click();
    const card = page.getByRole("complementary", { name: "Contacto" });
    // A wide screen opens the card by itself, a moment after the chat: open it only while it is still not there.
    const openCard = () =>
      expect(async () => {
        if (!(await card.isVisible()))
          await page.getByRole("button", { name: "Abrir el contacto de Acme news" }).click();
        await expect(card).toBeVisible({ timeout: 1500 });
      }).toPass({ timeout: 10_000 });
    await openCard();
    const switches = card.locator(".chan__switches").last().getByRole("switch");
    await expect(switches.first()).toHaveAccessibleName(/Todo lo de @acme\.example/);
    const address = card.getByRole("switch", { name: "news@acme.example" });
    await expect(address).not.toBeChecked();
    await switches.first().click();
    await expect(address).toBeChecked();
    await expect(address).toBeDisabled();
    await until(async () => {
      const { channels } = await rpc<{ channels: Array<{ id: string; email?: { blocked?: string[] } }> }>(
        "channels.list",
      );
      return channels.find((c) => c.id === id)?.email?.blocked?.includes("@acme.example") === true;
    });
    // Once the block is saved and the list reloads, the card the owner was using stays open, still saying it.
    await page.reload();
    await openCard();
    await expect(address).toBeChecked();
    await expect(address).toBeDisabled();
  } finally {
    await rpc("channels.set", { id, channel: null });
  }
});
