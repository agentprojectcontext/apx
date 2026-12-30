import { expect, newChannel, open, pickApp, rpc, test } from "./kit.ts";

test("Instagram shows a draft-only social channel and needs distinct webhook fields", async ({ page }) => {
  await rpc("setup.finish", {});
  await open(page);
  await newChannel(page);
  await pickApp(page, "Instagram");
  const dialog = page.getByRole("dialog", { name: "Conectar Instagram" });
  await expect(dialog.getByText(/Solo borradores en APX/)).toBeVisible();
  const connect = dialog.getByRole("button", { name: "Conectar", exact: true });
  await expect(connect).toBeDisabled();
  await dialog.getByLabel("ID de la cuenta de Instagram", { exact: true }).fill("17855555555555555");
  await dialog.getByLabel("Clave secreta de la app de Instagram", { exact: true }).fill("ab".repeat(16));
  await expect(connect).toBeDisabled();
  await dialog.getByLabel("Token de verificación", { exact: true }).fill("example-verify-token");
  await expect(connect).toBeEnabled();
});
