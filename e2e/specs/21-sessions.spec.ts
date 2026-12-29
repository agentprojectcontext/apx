// A chat's own menu: right-click a session in any Inbox view (or the chat header's "…") to pin, rename, archive or
// delete it.
import { expect, open, rpc, test } from "./kit.ts";

test("right-click a session: pin it to the top, rename it, archive and unarchive it, delete another", async ({
  page,
}) => {
  // Alone (without the setup spec first) the sandbox is a fresh install: its first-run setup would cover the panel.
  await rpc("setup.finish", {});
  const alfa = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "scout", title: "Sesión Alfa" });
  // Beta is the newer one (created apart from Alfa, so the two never tie on their time).
  await new Promise((r) => setTimeout(r, 1100));
  const beta = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "scout", title: "Sesión Beta" });
  await open(page);
  const menuItem = (name: string) => page.getByRole("menuitem", { name });

  // Pinning moves the session above the newer one, with a pin on it.
  const row = (text: string) => page.locator(".inbox__list .apx-convrow", { hasText: text });
  const order = async () => (await page.locator(".inbox__list .apx-convrow").allTextContents()).join("|");
  await expect(row("Sesión Beta")).toBeVisible();
  expect(await order()).toMatch(/Sesión Beta.*Sesión Alfa/);
  await row("Sesión Alfa").click({ button: "right" });
  await menuItem("Fijar arriba").click();
  await expect.poll(order).toMatch(/Sesión Alfa.*Sesión Beta/);
  await expect(
    page.locator(".inboxsec").filter({ hasText: "Fijados" }).locator(".apx-convrow", { hasText: "Sesión Alfa" }),
  ).toBeVisible();

  // Rename through the menu's dialog; an empty name goes back to the automatic title.
  await row("Sesión Alfa").click({ button: "right" });
  await menuItem("Renombrar").click();
  const rename = page.getByRole("dialog", { name: "Renombrar chat" });
  await rename.getByRole("textbox", { name: "Nombre" }).fill("Plan de viaje");
  await rename.getByRole("button", { name: "Guardar" }).click();
  await expect(rename).toBeHidden();
  await expect(row("Plan de viaje")).toBeVisible();
  await row("Plan de viaje").click({ button: "right" });
  await menuItem("Renombrar").click();
  await expect(rename.getByRole("textbox", { name: "Nombre" })).toHaveValue("Plan de viaje");
  await rename.getByRole("textbox", { name: "Nombre" }).fill("");
  await rename.getByRole("button", { name: "Guardar" }).click();
  await expect(row("Sesión Alfa")).toBeVisible();

  // Archive: out of the list, kept under Archived, back with Unarchive.
  await row("Sesión Alfa").click({ button: "right" });
  await menuItem("Archivar").click();
  await expect(row("Sesión Alfa")).toBeHidden();
  await page.locator(".inboxsec__toggle", { hasText: "Archivados" }).click();
  const archived = page.locator(".inboxsec", { hasText: "Archivados" }).locator(".apx-convrow", {
    hasText: "Sesión Alfa",
  });
  await expect(archived).toBeVisible();
  // Open, it is read: a notice where the composer was, and Unarchive there brings both back.
  await archived.click();
  const chat = page.locator(".chat");
  await expect(chat.getByText("Este chat está archivado. Desarchivalo para seguir.")).toBeVisible();
  await expect(chat.getByRole("textbox")).toHaveCount(0);
  await expect(chat.locator(".chat__archived")).toHaveCSS("border-top-style", "dashed");
  await page.screenshot({ path: test.info().outputPath("archived-chat.png") });
  await chat.getByRole("button", { name: "Desarchivar" }).click();
  await expect(chat.getByRole("textbox")).toBeVisible();
  await expect(row("Sesión Alfa")).toBeVisible();
  // The list's menu does the same.
  await row("Sesión Alfa").click({ button: "right" });
  await menuItem("Archivar").click();
  await expect(archived).toBeVisible();
  await archived.click({ button: "right" });
  await menuItem("Desarchivar").click();
  await expect(page.locator(".inboxsec__toggle", { hasText: "Archivados" })).toHaveCount(0);
  await expect(row("Sesión Alfa")).toBeVisible();

  // Delete asks first, then the chat is gone for good.
  await row("Sesión Beta").click({ button: "right" });
  await menuItem("Borrar").click();
  const confirm = page.getByRole("dialog", { name: "Borrar chat" });
  await expect(confirm).toContainText("Esta acción no se puede deshacer.");
  await confirm.getByRole("button", { name: "Borrar" }).click();
  await expect(confirm).toBeHidden();
  await expect(row("Sesión Beta")).toBeHidden();
  await expect(rpc("threads.get", { thread: beta.id })).rejects.toThrow(/not found/);

  await rpc("threads.delete", { thread: alfa.id });
});

test("the open chat's menu starts with Pin, not with opening it beside itself; the main chat cannot be archived or deleted", async ({
  page,
}) => {
  await open(page, "#thread=home");
  // Under the title: who answers and what it is, nothing more.
  await expect(page.locator(".chat__header").getByRole("button", { name: /^\S+ · Super-agente$/ })).toBeVisible();
  await page.locator(".chat__header").getByRole("button", { name: "Más" }).click();
  const items = page.getByRole("menuitem");
  await expect(items.first()).toHaveText(/Fijar arriba|Desfijar/);
  await expect(items.filter({ hasText: "vista dividida" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Resumir turnos anteriores" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Borrar" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("menuitem", { name: "Archivar" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText("El chat principal no se puede archivar ni borrar")).toBeVisible();
});
