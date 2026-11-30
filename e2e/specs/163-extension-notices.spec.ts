import fs from "node:fs";
import path from "node:path";
import { expect, open, openExtension, openExtensionSettings, rpc, test, world } from "./kit.ts";

test("notices and keys save together, notices are opt-in and stay off after reconnecting", async ({ page }, info) => {
  const { dir } = await world.info();
  const root = path.join(dir, "notice-extension");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, "apx-extension.json"),
    JSON.stringify({
      id: "northwind-events",
      name: "Northwind Events",
      version: "1.0.0",
      events: [{ name: "completed", description: "A cycle completed" }],
      secrets: [{ name: "token", label: "Access token", locales: { es: { label: "Token de acceso" } } }],
    }),
  );
  await rpc("extensions.install", { path: root });
  await rpc("extensions.enable", { id: "northwind-events", enabled: true });
  const initial = await rpc<{ config: { enabled: boolean } | null }>("extensions.events_get", {
    id: "northwind-events",
  });
  expect(initial.config?.enabled ?? false).toBe(false);
  await rpc("extensions.events_set", {
    id: "northwind-events",
    config: { enabled: false, thread: "home", quiet_start: 0, quiet_end: 0, time_zone: "Europe/Madrid" },
  });
  await open(page);
  await openExtension(page, "Northwind Events");
  let dialog = await openExtensionSettings(page);
  await expect(dialog.getByRole("checkbox", { name: "Enviar avisos", exact: true })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "Enviar avisos", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Retener avisos en horarios de silencio" }).click();
  await dialog.getByLabel("Silencio desde").fill("00:00");
  await dialog.getByLabel("Hasta", { exact: true }).fill("08:00");
  await dialog.getByRole("combobox", { name: "Zona horaria" }).click();
  const search = page.getByRole("combobox", { expanded: true }).last();
  await search.fill("Invalid/Zone");
  await expect(page.getByRole("option")).toHaveCount(0);
  await search.fill("UTC");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(dialog.getByRole("combobox", { name: "Zona horaria" })).toContainText("UTC");
  const beforeSave = await rpc<{ config: { enabled: boolean } | null }>("extensions.events_get", {
    id: "northwind-events",
  });
  expect(beforeSave.config?.enabled ?? false).toBe(false);
  // Keys are on the Connection tab; what was typed on General waits for the same Save.
  await dialog.getByRole("tab", { name: "Conexión", exact: true }).click();
  await dialog.getByLabel("Token de acceso", { exact: true }).fill("fixture-only");
  await expect(dialog.getByRole("button", { name: "Cancelar", exact: true })).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("extension-notices-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: info.outputPath("extension-notices-phone.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  // One Save sends everything in the dialog and closes it.
  await expect(dialog.getByRole("button", { name: "Guardar", exact: true })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(dialog).toBeHidden();
  const result = await rpc<{
    config: { enabled: boolean; thread: string; quiet_start: number; quiet_end: number; time_zone: string };
  }>("extensions.events_get", { id: "northwind-events" });
  expect(result.config).toEqual({ enabled: true, thread: "home", quiet_start: 0, quiet_end: 480, time_zone: "UTC" });
  const { extensions } = await rpc<{ extensions: { id: string; secrets: { name: string; set: boolean }[] }[] }>(
    "extensions.list",
  );
  expect(extensions.find((x) => x.id === "northwind-events")?.secrets).toMatchObject([{ name: "token", set: true }]);
  dialog = await openExtensionSettings(page);
  await expect(dialog.getByLabel("Silencio desde")).toHaveValue("00:00");
  await expect(dialog.getByRole("button", { name: "Guardar", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).last().click();
  await rpc("extensions.enable", { id: "northwind-events", enabled: false });
  await rpc("extensions.enable", { id: "northwind-events", enabled: true });
  await open(page);
  await page.getByRole("button", { name: "Marketplace", exact: true }).first().click();
  // The tab carries a count when an extension waits on the owner (another spec may leave one).
  await page.getByRole("button", { name: /^Tus extensiones(\s+\d+)?$/ }).click();
  await page
    .getByRole("main")
    .getByRole("button", { name: /^Northwind Events/ })
    .first()
    .click();
  dialog = await openExtensionSettings(page);
  await expect(dialog.getByRole("checkbox", { name: "Enviar avisos", exact: true })).not.toBeChecked();
});

test("options, keys and notices share one Save, and clearing a key waits for it", async ({ page }, info) => {
  const { dir } = await world.info();
  const root = path.join(dir, "dishwasher-extension");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, "apx-extension.json"),
    JSON.stringify({
      manifest: 2,
      id: "northwind-dishwasher",
      name: "Northwind Dishwasher",
      version: "1.0.0",
      events: [{ name: "completed", description: "A program finished" }],
      settings: [
        {
          name: "starts",
          label: "Allow explicit program starts",
          description: "Off by default. Prepare and confirm each start separately.",
          type: "boolean",
          default: false,
          locales: {
            es: {
              label: "Permitir arrancar programas",
              description: "Apagado de entrada. Cada arranque se prepara y se confirma por separado.",
            },
          },
        },
      ],
      secrets: [
        { name: "email", label: "Account email", locales: { es: { label: "Email de la cuenta" } } },
        { name: "password", label: "Account password", locales: { es: { label: "Contraseña de la cuenta" } } },
      ],
    }),
  );
  const id = "northwind-dishwasher";
  await rpc("extensions.install", { path: root });
  await rpc("extensions.enable", { id, enabled: true });
  await rpc("extensions.set_secret", { id, name: "email", value: "user@example.com" });
  await rpc("extensions.set_secret", { id, name: "password", value: "fixture-only" });
  await open(page);
  await openExtension(page, "Northwind Dishwasher");
  const dialog = await openExtensionSettings(page);
  const save = dialog.getByRole("button", { name: "Guardar", exact: true });
  await expect(dialog.getByText("Permitir arrancar programas")).toBeVisible();
  await expect(dialog.getByText("Allow explicit program starts")).toHaveCount(0);
  await expect(save).toHaveCount(1);
  await expect(save).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("extension-settings-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: info.outputPath("extension-settings-phone.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  await dialog.getByRole("switch", { name: "Permitir arrancar programas" }).click();
  await expect(dialog.getByRole("tab", { name: "Avanzado", exact: true })).toBeVisible();
  await dialog.getByRole("tab", { name: "Conexión", exact: true }).click();
  const password = dialog.locator(".tgtoken").filter({ has: page.getByLabel("Contraseña de la cuenta") });
  await password.getByRole("button", { name: "Borrar", exact: true }).click();
  await expect(password).toContainText("Se borra al guardar");
  await dialog.screenshot({ path: info.outputPath("extension-settings-pending.png") });
  const before = await rpc<{ extensions: { id: string; secrets: { name: string; set: boolean }[] }[] }>(
    "extensions.list",
  );
  expect(before.extensions.find((x) => x.id === id)?.secrets.every((s) => s.set)).toBe(true);
  await save.click();
  await expect(dialog).toBeHidden();
  const after = await rpc<{
    extensions: {
      id: string;
      secrets: { name: string; set: boolean }[];
      settings: { name: string; value?: unknown }[];
    }[];
  }>("extensions.list");
  const saved = after.extensions.find((x) => x.id === id);
  expect(saved?.secrets).toMatchObject([
    { name: "email", set: true },
    { name: "password", set: false },
  ]);
  expect(saved?.settings.find((s) => s.name === "starts")?.value).toBe(true);
});
